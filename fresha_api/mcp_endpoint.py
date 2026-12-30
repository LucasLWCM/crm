"""
Endpoint MCP (Streamable HTTP / JSON-RPC 2.0) montado em POST /mcp no fresha_api/server.py.

Permite conectar o Fresha diretamente ao Auto AI CRM em:
  Configurações → Servidor MCP externo

Autenticação aceita:
  - Authorization: Bearer <API_KEY>   (padrão do cliente MCP do CRM)
  - X-API-Key: <API_KEY>              (padrão REST da fresha_api)

Ferramentas expostas:
  Leitura (readOnlyHint=true):
    - fresha_listar_servicos
    - fresha_listar_profissionais
    - fresha_salao_aberto             (há alguém para responder agora? pelos bloqueios da agenda)
    - fresha_ver_horarios_livres      (já aplica as regras da agenda da Shirley)
    - fresha_buscar_cliente           (só o cadastro de quem está conversando)
    - fresha_meus_agendamentos        (só os de quem está conversando)
  Escrita (readOnlyHint=false — liberar explicitamente na tela de MCP do CRM):
    - fresha_criar_cliente
    - fresha_agendar
    - fresha_remarcar
    - fresha_confirmar_ou_cancelar
    - fresha_lista_espera

Quem está conversando: o CRM manda o telefone no cabeçalho X-Deskcomm-Contato-Telefone, tirado do
banco dele (ou só X-Deskcomm-Contato-Id, quando o WhatsApp não informa o número). Só os cabeçalhos
identificam a cliente; nada que a IA escreva nos argumentos vale. Sem eles, tudo que é de uma
cliente é recusado. As regras de horário ficam em agenda.py.

Qual agenda: o número da Shirley só alcança a agenda dela. O número do salão (cabeçalho
X-Deskcomm-Agenda: salao, posto pelo CRM) alcança Shirley, Maju e Ana, e as ferramentas ganham o
argumento `profissional`. Sem o cabeçalho, vale a regra mais restrita.
"""

from __future__ import annotations

import copy
import json
import logging
import os
import re
import secrets
import time
import unicodedata
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Optional
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Request, Response
from fastapi.responses import JSONResponse

from . import _historico, agenda
from . import client as fresha
from .client import NivelDesconhecido
from .config import TIMEZONE, SessionExpired

router = APIRouter()
log = logging.getLogger(__name__)

SHIRLEY_ID, MAJU_ID, ANA_ID = "2715506", "3287717", "3301035"
# As agendas do número do salão, pelo nome que a assistente usa.
PROFISSIONAIS = {"shirley": SHIRLEY_ID, "maju": MAJU_ID, "ana": ANA_ID}
NOMES = {SHIRLEY_ID: "Shirley", MAJU_ID: "Maju", ANA_ID: "Ana"}
# Na consulta de horários: a agenda escolhe por ela, pelo histórico.
SEM_PREFERENCIA = "sem_preferencia"
# Pedidos só disto vão para a Ana, sem perguntar preferência.
DA_ANA = ("tratamento", "detox", "finaliza", "penteado")
PROTOCOL_VERSION = "2025-03-26"

DIAS_SEMANA_PT = [
    "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira",
    "sexta-feira", "sábado", "domingo",
]


def _check_mcp_auth(request: Request) -> bool:
    expected = os.environ.get("API_KEY", "").strip()
    if not expected:
        return False
    auth = request.headers.get("authorization", "").strip()
    if auth.lower().startswith("bearer "):
        token = auth[7:].strip()
        if token and secrets.compare_digest(token, expected):
            return True
    x_key = request.headers.get("x-api-key", "").strip()
    if x_key and secrets.compare_digest(x_key, expected):
        return True
    return False


def _fmt_brl(price: Any, price_type: Optional[str]) -> str:
    try:
        num = float(str(price).replace(",", "."))
    except (TypeError, ValueError):
        num = 0.0
    pt = (price_type or "").upper()
    if pt == "FREE" or num <= 0:
        return "Sob avaliação / Gratuito"
    formatted = f"R$ {num:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    if pt in ("STARTS_AT", "FROM"):
        return f"a partir de {formatted}"
    return formatted


def _fmt_dur(seconds: Optional[int]) -> str:
    if not seconds or seconds <= 0:
        return "sob consulta"
    mins = round(seconds / 60)
    if mins < 60:
        return f"{mins} min"
    h, r = divmod(mins, 60)
    return f"{h}h" if r == 0 else f"{h}h{r:02d}"


CABECALHO_TELEFONE = "x-deskcomm-contato-telefone"
CABECALHO_CONTATO = "x-deskcomm-contato-id"
CABECALHO_HORAS_DA_EQUIPE = "x-deskcomm-horas-da-equipe"  # tiradas pelo CRM das mensagens que a equipe escreveu
CABECALHO_AGENDA = "x-deskcomm-agenda"  # "salao" no número do salão; ausente = só a agenda da Shirley
HORIZONTE_DIAS = 62  # até onde procuramos os próximos agendamentos da cliente
SERVICO_PADRAO = [("Corte de cabelo", 90)]
_MEMORIA_SEGUNDOS = 600
BUSCA_ABERTURA_DIAS = 30  # até onde procuramos quando o salão volta
# Agendamentos recém-criados: a leitura da Fresha pode demorar a mostrá-los, e o CRM pode repetir a chamada.
_recentes: dict[tuple, tuple[float, list[str]]] = {}
# O que foi marcado ou remarcado há pouco: a lista da Fresha leva alguns segundos para mostrar, e dois
# números disputam as mesmas vagas. Guarda (quando, profissional, evento) por agendamento.
_marcados: dict[str, tuple[float, str, list[dict]]] = {}
_ATRASO_DA_LISTA_SEGUNDOS = 60
# Cadastros criados aqui, por conversa: cobre a demora da busca da Fresha e os salvos sem telefone.
_cadastrados: dict[str, list[dict]] = {}


class Recusa(Exception):
    """Pedido negado por regra do salão. O texto vai para a IA como está."""


def _agora() -> datetime:
    return datetime.now(ZoneInfo(TIMEZONE)).replace(tzinfo=None)


def _ler_data(texto: Any) -> date:
    try:
        return date.fromisoformat(str(texto).strip())
    except ValueError:
        raise Recusa("Data inválida. Use AAAA-MM-DD.")


def _ler_momento(texto: Any) -> datetime:
    """Data e hora em Campo Grande. Instante com fuso (o do prompt vem em UTC) é convertido."""
    try:
        momento = datetime.fromisoformat(str(texto).strip().replace("Z", "+00:00"))
    except ValueError:
        raise Recusa("Valor inválido em quando. Use AAAA-MM-DDTHH:MM.")
    return momento.astimezone(ZoneInfo(TIMEZONE)).replace(tzinfo=None) if momento.tzinfo else momento


def _ler_hora(texto: Any) -> str:
    try:
        return datetime.strptime(str(texto).strip(), "%H:%M").strftime("%H:%M")
    except ValueError:
        raise Recusa("Hora inválida. Use HH:MM.")


def _chave_telefone(telefone: Any) -> Optional[str]:
    """Compara telefones ignorando formatação e o nono dígito, que o WhatsApp às vezes omite."""
    if str(telefone or "").startswith("contato:"):
        return str(telefone)
    d = re.sub(r"\D", "", str(telefone or ""))
    if len(d) in (12, 13) and d.startswith("55"):
        return f"55{d[2:4]}{d[-8:]}"
    return d if len(d) >= 8 else None


def _telefone_para_salvar(telefone: Any) -> Optional[str]:
    """O WhatsApp omite o nono dígito de alguns celulares, e a Fresha recusa o número sem ele."""
    if str(telefone).startswith("contato:"):
        return None
    d = re.sub(r"\D", "", str(telefone or ""))
    if len(d) == 12 and d.startswith("55") and d[4] in "6789":
        d = f"{d[:4]}9{d[4:]}"
    return f"+{d}"


def _arquivo_sem_telefone() -> Path:
    pasta = os.environ.get("FRESHA_DADOS_DIR") or Path(__file__).parent / ".dados"
    return Path(pasta) / "cadastros_sem_telefone.json"


def _ler_sem_telefone() -> dict[str, list[dict]]:
    try:
        return json.loads(_arquivo_sem_telefone().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def _guardar_sem_telefone(chave: str, cadastro: dict) -> None:
    """Sem telefone na Fresha, só este arquivo liga o cadastro à conversa. Falhar aqui não impede agendar."""
    try:
        todos = _ler_sem_telefone()
        todos.setdefault(chave, []).append(cadastro)
        arquivo = _arquivo_sem_telefone()
        arquivo.parent.mkdir(exist_ok=True)
        novo = arquivo.with_suffix(".tmp")
        novo.write_text(json.dumps(todos, ensure_ascii=False), encoding="utf-8")
        novo.replace(arquivo)
    except OSError as exc:
        log.error("não guardei o cadastro sem telefone: %s", exc)


def _cadastros_da_conversa(telefone: Optional[str]) -> list[dict]:
    chave = _chave_telefone(telefone)
    if not chave:
        raise Recusa("Não recebi o telefone desta conversa. Passe o atendimento para a equipe.")
    achados = [] if chave.startswith("contato:") else [
        {"cliente_id": str(c["id"]), "nome": c.get("name") or c.get("firstName") or ""}
        for c in fresha.search_clients(chave[-8:], 25)
        if _chave_telefone(c.get("contactNumber")) == chave
    ]
    for c in _cadastrados.get(chave, []) + _ler_sem_telefone().get(chave, []):
        if c["cliente_id"] not in {a["cliente_id"] for a in achados}:
            achados.append(c)
    return achados


_criados: dict[str, str] = {}


def _criados_ha_pouco(eventos: list[dict]) -> dict[str, str]:
    """Quando foi criado cada agendamento das últimas 24 horas.

    A agenda não traz essa data, e a consulta é uma por agendamento. Como a Fresha numera em ordem de
    criação, basta ir do maior número para o menor e parar no primeiro antigo."""
    limite = (datetime.now(timezone.utc) - timedelta(hours=24)).strftime("%Y-%m-%dT%H:%M:%SZ")
    novos = {}
    for aid in sorted({str(a["appointmentId"]) for a in eventos if str(a["appointmentId"]).isdigit()}, key=int, reverse=True):
        try:
            criado = _criados.get(aid) or str(fresha.get_appointment(aid).get("createdAt") or "")
        except Exception as exc:  # a etiqueta não pode derrubar o funil: a próxima rodada tenta de novo
            log.warning("não li a criação do agendamento: %s", type(exc).__name__)
            break
        if criado:
            _criados[aid] = criado
        if criado < limite:
            break
        novos[aid] = criado
    return novos


def visitas(inicio: str, fim: str) -> list[dict]:
    """Agenda resumida para o funil do CRM: identifica a cliente só pela chave do telefone, sem nome.

    `criado_em` só vem no agendamento criado nas últimas 24 horas."""
    eventos = fresha.list_appointments(inicio, fim)
    criados = _criados_ha_pouco(eventos)
    chaves = {c["cliente_id"]: k for k, cs in _ler_sem_telefone().items() for c in cs}
    return [
        {
            "agendamento_id": a["appointmentId"],
            "cliente": chaves.get(str(a["customerId"])) or _chave_telefone(a.get("customerPhone")),
            "inicio": a["start"][:16],
            "status": a["systemStatus"],
            "servico": (a.get("serviceName") or "").strip(),
            "preco_centavos": round(float(a.get("price") or 0) * 100),
            "criado_em": criados.get(str(a["appointmentId"])),
        }
        for a in eventos
    ]


def lembra_o_salao(dia: str) -> bool:
    """Chave dos lembretes da Maju e da Ana: `ligado`, ou uma data, que vale só para aquele dia.

    Desligada, a rotina só olha a agenda da Shirley."""
    return os.environ.get("LEMBRETES_DO_SALAO", "").strip().lower() in ("ligado", dia)


def a_confirmar(dia: str) -> list[dict]:
    """Agenda do dia, uma linha por telefone, para a rotina que pede confirmação de presença.

    `numero` diz por qual WhatsApp falar: quem tem horário com a Shirley é lembrada só pelo dela."""
    chaves = {c["cliente_id"]: k for k, cs in _ler_sem_telefone().items() for c in cs}
    quem = list(NOMES) if lembra_o_salao(dia) else [SHIRLEY_ID]
    linhas: dict[str, dict] = {}
    for a in sorted(fresha.list_appointments(dia, dia, employee_ids=quem), key=lambda a: a["start"]):
        cliente_id = str(a["customerId"])
        chave = chaves.get(cliente_id) or _chave_telefone(a.get("customerPhone")) or f"sem_telefone:{cliente_id}"
        linha = linhas.setdefault(
            chave, {"cliente": chave, "telefone": a.get("customerPhone"), "numero": "salao", "agendamentos": []}
        )
        if str(a.get("employeeId")) == SHIRLEY_ID:
            linha["numero"] = "shirley"
        if any(x["agendamento_id"] == str(a["appointmentId"]) for x in linha["agendamentos"]):
            continue  # outro serviço da mesma comanda
        linha["agendamentos"].append(
            {
                "agendamento_id": str(a["appointmentId"]),
                "cliente_id": cliente_id,
                "nome": ((a.get("customerName") or "").split() or [""])[0],
                "hora": a["start"][11:16],
                "status": a["systemStatus"],
                "profissional": NOMES.get(str(a.get("employeeId")), ""),
            }
        )
    return list(linhas.values())


def testes_de_mechas(desde: str) -> list[dict]:
    """Testes de mechas já terminados desde esse dia, para a rotina que cobra o orçamento. Falta e cancelamento ficam de fora."""
    agora = _agora()
    return [
        {
            "cliente_id": str(a["customerId"]),
            "nome": (a.get("customerName") or "").strip(),
            "telefone": a.get("customerPhone"),
            "dia": a["start"][:10],
            "hora": a["start"][11:16],
            "profissional": NOMES.get(str(a.get("employeeId")), a.get("employeeName") or ""),
            "numero": "shirley" if str(a.get("employeeId")) == SHIRLEY_ID else "salao",
        }
        for a in sorted(fresha.list_appointments(desde, agora.date().isoformat()), key=lambda a: a["start"])
        if (a.get("serviceName") or "").strip().lower() == "teste de mechas"
        and a.get("systemStatus") not in ("NO_SHOW", "CANCELLED")
        and datetime.fromisoformat(a["end"][:16]) <= agora.replace(tzinfo=None)
    ]


def atendidas(dia: str) -> list[dict]:
    """Quem compareceu nesse dia, uma linha por telefone, para a pesquisa de satisfação.

    Quem só fez teste de mechas ou avaliação fica de fora. `numero` é o WhatsApp que fala com ela: o da
    Shirley quando a Shirley a atendeu."""
    chaves = {c["cliente_id"]: k for k, cs in _ler_sem_telefone().items() for c in cs}
    linhas: dict[str, dict] = {}
    for a in sorted(fresha.list_appointments(dia, dia), key=lambda a: a["start"]):
        servico = (a.get("serviceName") or "").strip().lower()
        if not a.get("customerId") or a.get("systemStatus") in ("NO_SHOW", "CANCELLED"):
            continue
        if servico == "teste de mechas" or servico.startswith("avaliação"):
            continue
        cliente_id = str(a["customerId"])
        chave = _chave_telefone(a.get("customerPhone")) or chaves.get(cliente_id)
        if not chave:
            continue
        linha = linhas.setdefault(
            chave,
            {
                "cliente_id": cliente_id,
                "nome": (a.get("customerName") or "").strip(),
                "telefone": a.get("customerPhone") or None,
                "contact_id": chave[len("contato:"):] if chave.startswith("contato:") else None,
                "numero": "salao",
                "profissionais": [],
            },
        )
        quem = NOMES.get(str(a.get("employeeId")))
        if quem and quem not in linha["profissionais"]:
            linha["profissionais"].append(quem)
        if str(a.get("employeeId")) == SHIRLEY_ID:
            linha["numero"] = "shirley"
    for linha in linhas.values():
        if linha["numero"] == "shirley":
            linha["profissionais"] = [NOMES[SHIRLEY_ID]]
    return list(linhas.values())


def vagas_da_espera() -> list[dict]:
    """Quem está na lista de espera, por ordem de chegada, e os horários que hoje serviriam para ela.

    Fica de fora o que não é automático: serviço da equipe e profissional sem agenda aqui."""
    hoje, agora = _agora().date(), _agora()
    pedidos = []
    for e in sorted(fresha.list_waitlist("REQUESTED"), key=lambda e: str(e.get("createdAt") or "")):
        niveis = [s.get("pricingLevelId") for s in e.get("services") or []]
        pedidas = {str(p["id"]) for s in e.get("services") or [] for p in s.get("employees") or []}
        if not niveis or not all(niveis) or (pedidas and not pedidas & set(NOMES)):
            continue
        try:
            servicos = _servicos({"niveis_preco_ids": niveis}, True)
        except (Recusa, ValueError):
            continue
        so_da_ana = all(any(p in nome.lower() for p in DA_ANA) for _, nome, _ in servicos)
        fazem = set.intersection(*(set(map(str, fresha.pricing_level_info(pid)["employeeIds"])) for pid, _, _ in servicos))
        quem = [p for p in NOMES if p in (pedidas or ({ANA_ID} if so_da_ana else {SHIRLEY_ID, MAJU_ID})) and p in fazem]
        dias: dict[date, list[tuple[str, str]]] = {}
        for t in e.get("preferredTimes") or []:
            d = max(date.fromisoformat(t["fromDate"]), hoje)
            while d <= min(date.fromisoformat(t["toDate"]), hoje + timedelta(days=BUSCA_ABERTURA_DIAS)):
                dias.setdefault(d, []).append(((t.get("fromTime") or "00:00")[:5], (t.get("toTime") or "23:59")[:5]))
                d += timedelta(days=1)
        if quem:
            pedidos.append((e, servicos, quem, dias))

    agendas = {}
    for prof in NOMES:
        dela = [d for _, _, quem, dias in pedidos if prof in quem for d in dias]
        if dela:
            agendas[prof] = _agenda_de(prof, min(dela), max(dela))

    linhas = []
    for e, servicos, quem, dias in pedidos:
        duracoes = [(n, m) for _, n, m in servicos]
        vagas = []
        for d in sorted(dias):
            for prof in quem:
                eventos = agendas[prof]
                if any(str(ev.get("customerId")) == str(e["customerId"]) and ev["start"][:10] == d.isoformat() for ev in eventos):
                    continue
                livres = (agenda.horarios_do_dia if prof == SHIRLEY_ID else agenda.horarios_uma_por_vez)(d, duracoes, eventos, agora)
                vagas += [
                    {"profissional_id": prof, "profissional": NOMES[prof], "dia": d.isoformat(), "hora": h}
                    for h in livres["manha"] + livres["tarde"] if any(de <= h <= ate for de, ate in dias[d])
                ]
        linhas.append({
            "espera_id": str(e["waitlistId"]),
            "telefone": e.get("customerPhone"),
            "nome": ((e.get("customerName") or "").split() or [""])[0],
            "numero": "shirley" if quem == [SHIRLEY_ID] else "salao",
            "servicos": [n for n, _ in duracoes],
            "vagas": vagas,
        })
    return linhas


def _sair_da_espera(cliente: str, dia: date, nomes: set[str]) -> None:
    """Conseguiu o horário que esperava: sai da lista. Marcou outro dia ou serviço: continua nela."""
    try:
        for e in fresha.list_waitlist("REQUESTED"):
            if (
                str(e.get("customerId")) == cliente
                and {fresha.pricing_level_info(s["pricingLevelId"])["serviceName"].strip() for s in e.get("services") or []} <= nomes
                and any(t["fromDate"] <= dia.isoformat() <= t["toDate"] for t in e.get("preferredTimes") or [])
            ):
                fresha.remove_from_waitlist(e["waitlistId"])
    except Exception:  # o agendamento já está feito: a lista não pode desfazê-lo
        log.warning("não consegui tirar a cliente da lista de espera", exc_info=True)


def _ja_cadastrada(cadastros: list[dict], completo: str, outra_pessoa: bool) -> Optional[dict]:
    """Basta o primeiro nome, salvo para uma segunda pessoa: mãe e filha podem ter o mesmo."""
    if outra_pessoa:
        return next((c for c in cadastros if _sem_acento(c["nome"]) == completo), None)
    return next((c for c in cadastros if _sem_acento(c["nome"]).split()[:1] == completo.split()[:1]), None)


def _criar_cliente(args: dict[str, Any], telefone: Optional[str]) -> tuple[str, Any]:
    """Só o nome é obrigatório: dado ruim ou recusado fica de fora para não impedir o agendamento."""
    nome, sobrenome = str(args.get("nome") or "").strip(), str(args.get("sobrenome") or "").strip()
    if not nome:
        raise Recusa("Informe o nome da cliente.")
    completo, outra = _sem_acento(f"{nome} {sobrenome}"), bool(args.get("outra_pessoa", False))
    existente = _ja_cadastrada(_cadastros_da_conversa(telefone), completo, outra)
    if existente:
        return f"{existente['nome']} já tem cadastro (cliente_id={existente['cliente_id']}).", existente

    avisos = []
    try:
        nascimento = _ler_nascimento(args.get("data_nascimento"))
    except Recusa:
        nascimento = None
        avisos.append("A data de nascimento não era válida e ficou de fora.")
    if len(completo.split()) > 1 and any(
        _sem_acento(c.get("name") or "") == completo for c in fresha.search_clients(completo, 25)
    ):
        avisos.append(
            "Há outro cadastro com esse nome em outro telefone: a equipe confere depois. Não comente isso com a cliente."
        )

    numero, email = _telefone_para_salvar(telefone), str(args.get("email") or "").strip()
    # Do cadastro mais completo ao mínimo; o e-mail cai antes do telefone.
    tentativas = list(dict.fromkeys([(numero, email), (numero, ""), (None, email), (None, "")]))
    for i, (fone, mail) in enumerate(tentativas):
        try:
            novo = {"cliente_id": str(fresha.create_client(nome, sobrenome, mail, fone, birthday=nascimento)["id"]), "nome": f"{nome} {sobrenome}".strip()}
            break
        except SessionExpired:
            raise
        except Exception as exc:
            # A Fresha pode ter gravado antes de o erro chegar: confere para não duplicar.
            novo = _ja_cadastrada(_cadastros_da_conversa(telefone), completo, outra)
            if novo:
                break
            log.warning("cadastro recusado na tentativa %d de %d (%s)", i + 1, len(tentativas), type(exc).__name__)
            if i == len(tentativas) - 1:
                raise

    chave = _chave_telefone(telefone)
    _cadastrados.setdefault(chave, []).append(novo)
    if fone is None:
        _guardar_sem_telefone(chave, novo)
        avisos.append("O telefone não foi salvo no cadastro.")
    return " ".join(
        [f"Cliente cadastrada no Fresha (cliente_id={novo['cliente_id']}).", *avisos, "Siga com fresha_agendar, sem pedir mais dados."]
    ), {"cliente_id": novo["cliente_id"]}


def _cliente_da_conversa(args: dict[str, Any], telefone: Optional[str]) -> str:
    ids = [c["cliente_id"] for c in _cadastros_da_conversa(telefone)]
    pedido = str(args.get("cliente_id") or "").strip()
    if not pedido and len(ids) == 1:
        return ids[0]
    if not pedido and ids:
        raise Recusa("Este telefone tem mais de um cadastro. Informe o cliente_id de quem é o horário (fresha_buscar_cliente).")
    if pedido not in ids:
        raise Recusa(
            "Esse cadastro não é do telefone desta conversa. Use fresha_buscar_cliente ou fresha_criar_cliente."
        )
    return pedido


def _minutos(ev: dict) -> int:
    return int((datetime.fromisoformat(ev["end"][:16]) - datetime.fromisoformat(ev["start"][:16])).total_seconds() // 60)


def _proximos_da_conversa(telefone: Optional[str]) -> list[dict]:
    """Próximos agendamentos de quem está conversando, com todas as profissionais."""
    ids = {c["cliente_id"] for c in _cadastros_da_conversa(telefone)}
    if not ids:
        return []
    agora = _agora()
    eventos: list[dict] = []
    for desvio in range(0, HORIZONTE_DIAS, 31):  # a leitura é feita em janelas de até 31 dias
        ini = agora.date() + timedelta(days=desvio)
        eventos += fresha.list_appointments(ini.isoformat(), (ini + timedelta(days=30)).isoformat())
    por_id: dict[str, dict] = {}
    for ev in eventos:
        if str(ev.get("customerId")) not in ids or datetime.fromisoformat(ev["start"][:16]) <= agora:
            continue
        item = por_id.setdefault(
            str(ev["appointmentId"]),
            {
                "agendamento_id": str(ev["appointmentId"]),
                "cliente_id": str(ev["customerId"]),
                "data": ev["start"][:10],
                "hora": ev["start"][11:16],
                "minutos": 0,
                "servicos": [],
                "profissional_id": str(ev.get("employeeId")),
                "profissional": ev.get("employeeName"),
                "status": ev.get("systemStatus"),
            },
        )
        item["servicos"].append((ev.get("serviceName") or "").strip())
        item["minutos"] = max(item["minutos"], _minutos(ev))
    return list(por_id.values())


def _agendamento_da_conversa(
    args: dict[str, Any], telefone: Optional[str], salao: bool, so_confirma: bool = False
) -> tuple[dict, list[dict]]:
    proximos = _proximos_da_conversa(telefone)
    pedido = str(args.get("agendamento_id") or "").strip()
    for item in proximos:
        if item["agendamento_id"] == pedido:
            # O lembrete único cita também o penteado: confirmar presença não mexe nele.
            if not (so_confirma and lembra_o_salao(item["data"])):
                for nome in item["servicos"]:
                    _so_a_equipe_marca(nome, salao)
            return item, proximos
    raise Recusa(
        "Não encontrei esse agendamento entre os próximos desta cliente. Use fresha_meus_agendamentos."
    )


def _so_a_equipe_marca(nome: str, salao: bool) -> None:
    if salao and "penteado" in nome.lower():
        return
    if agenda.eh_de_outra_pessoa(nome):
        raise Recusa(f"{nome.strip()} é com a equipe. Não ofereça horário: avise a cliente e passe o atendimento.")


def _nivel(pid: str) -> dict:
    try:
        return fresha.pricing_level_info(pid)
    except NivelDesconhecido:
        raise Recusa(
            "Nada foi gravado: o código do serviço em niveis_preco_ids veio vazio ou não existe. Pegue o nivel_preco_id "
            "em fresha_listar_servicos e chame esta ferramenta de novo agora, sem comentar com a cliente."
        ) from None


def _servicos(args: dict[str, Any], salao: bool) -> list[tuple[str, str, int]]:
    """[(nivel_preco_id, nome, minutos)] dos serviços pedidos, conferidos no catálogo."""
    ids = args.get("niveis_preco_ids") or []
    ids = list(dict.fromkeys(str(i).strip() for i in (ids if isinstance(ids, list) else [ids])))
    servicos = []
    for pid in ids:
        info = _nivel(pid)
        if "masculino" in info["serviceName"].lower():
            raise Recusa("Corte masculino é o mesmo Corte de cabelo, pelo mesmo valor. Use o nivel_preco_id do Corte de cabelo.")
        if "anivers" in info["serviceName"].lower():
            raise Recusa("O Tratamento Aniversário é com a equipe. Avise a cliente e passe o atendimento.")
        _so_a_equipe_marca(info["serviceName"], salao)
        if fresha.is_internal_service(info["serviceName"]):
            raise Recusa("Esse serviço é de uso interno e não pode ser oferecido. Se a cliente insistir, passe para a equipe.")
        servicos.append((pid, info["serviceName"].strip(), round((info["durationSeconds"] or 0) / 60)))
    return servicos


def _quem_atende(args: dict[str, Any], servicos: list[tuple[str, str, int]], salao: bool) -> str:
    """O id da profissional. No número da Shirley é sempre ela; no do salão, a pedida ou a Ana."""
    if not salao:
        _so_desta_agenda(args.get("profissional_id"), salao)
        prof = SHIRLEY_ID
    elif args.get("profissional"):
        pedida = _sem_acento(str(args["profissional"])).split()[0]
        if pedida not in PROFISSIONAIS:
            raise Recusa("Profissional inválida. Use shirley, maju ou ana; para outra pessoa, passe para a equipe.")
        prof = PROFISSIONAIS[pedida]
    elif servicos and all(any(p in nome.lower() for p in DA_ANA) for _, nome, _ in servicos):
        prof = ANA_ID
    else:
        raise Recusa("Falta saber a profissional: pergunte se a cliente tem preferência entre a Shirley e a Maju.")
    for pid, nome, _ in servicos:
        if prof not in fresha.pricing_level_info(pid)["employeeIds"]:
            raise Recusa(
                f"{nome} não é feito pela {NOMES[prof]}. " + ("Veja quem faz em fresha_listar_servicos." if salao else "Passe para a equipe.")
            )
    return prof


def _so_desta_agenda(profissional_id: Any, salao: bool) -> None:
    pedida = str(profissional_id or SHIRLEY_ID).strip()
    if salao and pedida not in NOMES:
        raise Recusa("Só as agendas da Shirley, da Maju e da Ana são automáticas. Para outra profissional, passe para a equipe.")
    if not salao and pedida != SHIRLEY_ID:
        raise Recusa("Só a agenda da Shirley é automática. Para outra profissional, passe para a equipe.")


def _agenda_de(prof: str, inicio: date, fim: date) -> list[dict]:
    """Uma profissional por vez: na consulta conjunta a Fresha não diz de quem é cada bloqueio."""
    eventos = fresha.list_appointments(inicio.isoformat(), fim.isoformat(), employee_ids=[prof], include_blocks=True)
    agora = time.monotonic()
    for aid in [a for a, (quando, _, _) in _marcados.items() if agora - quando > _ATRASO_DA_LISTA_SEGUNDOS]:
        del _marcados[aid]
    novos = {aid: evs for aid, (_, dela, evs) in _marcados.items() if dela == prof}
    return [e for e in eventos if str(e.get("appointmentId")) not in novos] + [
        ev for evs in novos.values() for ev in evs if inicio.isoformat() <= ev["start"][:10] <= fim.isoformat()
    ] + [
        {"type": "BLOCK", "title": "Fechado pela gerente", "start": f"{f['dia']}T{f['de']}:00", "end": f"{f['dia']}T{f['ate']}:00"}
        for f in _ler_fechamentos()
        if prof == SHIRLEY_ID and inicio.isoformat() <= f["dia"] <= fim.isoformat()
    ]


def _arquivo_de_fechamentos() -> Path:
    return _arquivo_sem_telefone().with_name("fechamentos.json")


def _ler_fechamentos() -> list[dict]:
    """Arquivo ilegível derruba a leitura da agenda de propósito: ignorá-lo ofereceria o período fechado."""
    try:
        return json.loads(_arquivo_de_fechamentos().read_text(encoding="utf-8"))
    except FileNotFoundError:
        return []


def _gravar_fechamentos(todos: list[dict]) -> None:
    hoje = _agora().date().isoformat()
    arquivo = _arquivo_de_fechamentos()
    arquivo.parent.mkdir(exist_ok=True)
    novo = arquivo.with_suffix(".tmp")
    novo.write_text(json.dumps([f for f in todos if f["dia"] >= hoje]), encoding="utf-8")
    novo.replace(arquivo)


def fechar_agenda(dia: str, de: str, ate: str) -> None:
    """Fecha um período da agenda da Shirley para novos horários, sem mexer na Fresha.

    Sem isto, a tarde que a gerente desmarcou voltaria a ser oferecida, inclusive à lista de espera."""
    novo = {"dia": dia, "de": de, "ate": ate}
    todos = _ler_fechamentos()
    if novo not in todos:
        _gravar_fechamentos([*todos, novo])


def reabrir_agenda(dia: str) -> int:
    """Desfaz os fechamentos do dia. Bloqueio feito na Fresha continua lá."""
    todos = _ler_fechamentos()
    ficam = [f for f in todos if f["dia"] != dia]
    if len(ficam) != len(todos):
        _gravar_fechamentos(ficam)
    return len(todos) - len(ficam)


def recusa_do_encaixe(agendamento_id: str, dia: str, hora: str) -> Optional[str]:
    """Motivo para esta cliente da Shirley não caber nesse dia e hora, ou None. Fora do ritmo a gerente pode."""
    atual = fresha.get_appointment(agendamento_id)["start"][:10]
    itens = [e for e in fresha.list_appointments(atual, atual, employee_ids=[SHIRLEY_ID]) if str(e.get("appointmentId")) == agendamento_id]
    if len({e["start"][:16] for e in itens}) != 1:
        return "Os serviços dela têm horários diferentes ou não são só com a Shirley."
    novo = date.fromisoformat(dia)
    eventos = [e for e in _agenda_de(SHIRLEY_ID, novo, novo) if str(e.get("appointmentId")) != agendamento_id]
    servicos = [((e.get("serviceName") or "").strip(), _minutos(e)) for e in itens]
    return agenda.recusa_do_horario(novo, hora, servicos, eventos, _agora(), str(itens[0].get("customerId")), True)


def _lembrar_marcado(
    aid: str, prof: str, dia: date, hora: str, servicos: list[tuple[str, int]], cliente: str, ja_estavam: tuple[dict, ...] = ()
) -> None:
    inicio = datetime.fromisoformat(f"{dia.isoformat()}T{hora}")
    _marcados[aid] = (
        time.monotonic(),
        prof,
        [
            *ja_estavam,
            *(
                {
                    "appointmentId": aid,
                    "start": inicio.isoformat(),
                    "end": (inicio + timedelta(minutes=minutos)).isoformat(),
                    "customerId": cliente,
                    "serviceName": nome,
                    "employeeId": prof,
                }
                for nome, minutos in servicos
            ),
        ],
    )


def _esquecer_recente(agendamento_id: str) -> None:
    _marcados.pop(agendamento_id, None)
    for chave in [k for k, (_, ids) in _recentes.items() if agendamento_id in ids]:
        del _recentes[chave]


def _conferir_horario(
    prof: str, acao: str, dia: date, hora: str, servicos: list[tuple[str, int]], eventos: list[dict], cliente: str, args: dict[str, Any], horas_da_equipe: frozenset[str]
) -> None:
    """O horário que a equipe ofereceu pode quebrar o ritmo, mas só se a hora está nas mensagens dela."""
    agora, escrita = _agora(), hora in horas_da_equipe
    da_equipe = escrita and args.get("passado_pela_equipe") is True
    recusa = agenda.recusa_do_horario if prof == SHIRLEY_ID else agenda.recusa_uma_por_vez
    motivo = recusa(dia, hora, servicos, eventos, agora, cliente, da_equipe)
    if not motivo:
        return
    if da_equipe:
        raise Recusa(
            f"{acao} {motivo} Como foi a equipe que passou esse horário, não ofereça outro: "
            "avise a cliente que a equipe vai confirmar e passe o atendimento (request_human_handoff)."
        )
    if escrita and recusa(dia, hora, servicos, eventos, agora, cliente, True) is None:
        raise Recusa(
            f"{acao} {motivo} Mas a equipe escreveu {hora} nesta conversa: se foi ela que ofereceu esse dia e hora, "
            "chame de novo com passado_pela_equipe=true."
        )
    raise Recusa(f"{acao} {motivo} Consulte fresha_ver_horarios_livres.")


def _agendar(args: dict[str, Any], telefone: Optional[str], horas_da_equipe: frozenset[str], salao: bool) -> tuple[str, Any]:
    dia, hora = _ler_data(args.get("data")), _ler_hora(args.get("hora"))
    servicos = _servicos(args, salao)
    if not servicos:
        raise Recusa("Informe o serviço em niveis_preco_ids.")
    prof = _quem_atende(args, servicos, salao)
    cliente = _cliente_da_conversa(args, telefone)

    chave = (cliente, prof, tuple(sorted(s[0] for s in servicos)), dia, hora)
    feito = _recentes.get(chave)
    if feito and time.monotonic() - feito[0] < _MEMORIA_SEGUNDOS:
        ids = feito[1]
        return f"Esse agendamento já estava feito (agendamento_id={', '.join(ids)}).", {"agendamento_ids": ids}

    eventos = _agenda_de(prof, dia, dia)
    nomes = {nome for _, nome, _ in servicos}
    dela = [ev for ev in eventos if ev.get("type") != "BLOCK" and str(ev.get("customerId")) == cliente]
    for ev in dela:
        existente = (ev.get("serviceName") or "").strip()
        if existente in nomes or ev["start"][11:16] != hora:
            raise Recusa(
                f"A cliente já tem {existente} nesse dia às {ev['start'][11:16]}. "
                "Confirme com ela; se for para mudar, use fresha_remarcar."
            )
    _conferir_horario(prof, "Não agendei.", dia, hora, [(n, m) for _, n, m in servicos], eventos, cliente, args, horas_da_equipe)

    # Tudo na mesma comanda: a recepção dá uma baixa só. O que ela já tinha nessa hora também.
    niveis = [pid for pid, _, _ in servicos]
    aid = str(dela[0]["appointmentId"]) if dela else ""
    if aid:
        try:
            fresha.add_services(aid, niveis)
        except ValueError:  # recusado antes de gravar: a comanda dela não comporta mais um
            aid, dela = "", []
    if not aid:
        aid = str(fresha.book_appointment(cliente, niveis, prof, dia.isoformat(), hora)["appointmentId"])
    ids = [aid]
    _lembrar_marcado(
        aid, prof, dia, hora, [(n, m) for _, n, m in servicos], cliente, tuple(ev for ev in dela if str(ev["appointmentId"]) == aid)
    )
    _recentes[chave] = (time.monotonic(), ids)
    _sair_da_espera(cliente, dia, nomes)
    return (
        f"Agendamento confirmado no Fresha! {', '.join(n for _, n, _ in servicos)} em "
        f"{dia.strftime('%d/%m/%Y')} às {hora} (agendamento_id={', '.join(ids)}). "
        "Avise a cliente nesta resposta que este horário ficou agendado, mesmo que ainda vá pedir outra coisa.",
        {"agendamento_ids": ids},
    )


def _remarcar(args: dict[str, Any], telefone: Optional[str], horas_da_equipe: frozenset[str], salao: bool) -> tuple[str, Any]:
    dia, hora = _ler_data(args.get("data")), _ler_hora(args.get("hora"))
    atual, proximos = _agendamento_da_conversa(args, telefone, salao)
    prof = atual["profissional_id"]
    _so_desta_agenda(prof, salao)
    aid = atual["agendamento_id"]
    if (atual["data"], atual["hora"]) == (dia.isoformat(), hora):
        raise Recusa("O agendamento já está nesse dia e horário.")
    if any(
        p["agendamento_id"] != aid and p["cliente_id"] == atual["cliente_id"] and p["data"] in (atual["data"], dia.isoformat())
        for p in proximos
    ):
        raise Recusa("A cliente tem mais de um agendamento nesse dia. Passe a remarcação para a equipe.")
    itens = [e for e in fresha.list_appointments(atual["data"], atual["data"]) if str(e.get("appointmentId")) == aid]
    if len({(e["start"][:16], str(e.get("employeeId"))) for e in itens}) != 1:
        raise Recusa("Os serviços desse agendamento têm horários ou profissionais diferentes. Passe a remarcação para a equipe.")
    servicos = [((e.get("serviceName") or "").strip(), _minutos(e)) for e in itens]

    eventos = [e for e in _agenda_de(prof, dia, dia) if str(e.get("appointmentId")) != aid]
    _conferir_horario(prof, "Não remarquei.", dia, hora, servicos, eventos, atual["cliente_id"], args, horas_da_equipe)
    res = fresha.reschedule(aid, dia.isoformat(), hora, bool(args.get("avisar_cliente", False)))
    _esquecer_recente(aid)
    _lembrar_marcado(aid, prof, dia, hora, servicos, atual["cliente_id"])
    _sair_da_espera(atual["cliente_id"], dia, {n for n, _ in servicos})
    return f"Agendamento {aid} remarcado para {dia.strftime('%d/%m/%Y')} às {hora}.", res


TOOLS: list[dict[str, Any]] = [
    {
        "name": "fresha_listar_servicos",
        "description": (
            "Consulta ao vivo no Fresha a lista de procedimentos, preços atuais (R$), "
            "durações, profissionais e nivel_preco_id para agendamento."
        ),
        "annotations": {"readOnlyHint": True},
        "inputSchema": {
            "type": "object",
            "properties": {
                "busca": {
                    "type": "string",
                    "description": "Filtro opcional por nome do procedimento ou categoria (ex: 'corte', 'mechas', 'maquiagem').",
                },
            },
        },
    },
    {
        "name": "fresha_listar_profissionais",
        "description": "Lista todas as profissionais ativas do Atemporal Salon no Fresha com seus IDs.",
        "annotations": {"readOnlyHint": True},
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "fresha_salao_aberto",
        "description": (
            "Diz se o salão está atendendo num momento, pela agenda real (folga, feriado e recesso aparecem nela), "
            "e quando volta. Use só quando já for passar a conversa para a equipe ou quando perguntarem se abrem em tal "
            "dia. Para agendar ou oferecer horário não use: consulte fresha_ver_horarios_livres."
        ),
        "annotations": {"readOnlyHint": True},
        "inputSchema": {
            "type": "object",
            "properties": {
                "quando": {
                    "type": "string",
                    "description": "Momento em AAAA-MM-DDTHH:MM, horário de Campo Grande (padrão: agora).",
                },
            },
        },
    },
    {
        "name": "fresha_ver_horarios_livres",
        "description": (
            "Consulta a agenda real da Shirley e retorna os horários livres, já descontando bloqueios, "
            "folgas, horários passados e as regras do salão. Informe os serviços: a duração muda as vagas. "
            "A primeira linha diz o horário mais próximo; se o período pedido estiver cheio, já é o próximo depois dele."
        ),
        "annotations": {"readOnlyHint": True},
        "inputSchema": {
            "type": "object",
            "properties": {
                "data_inicio": {
                    "type": "string",
                    "description": "Data inicial no formato YYYY-MM-DD (padrão: hoje).",
                },
                "dias": {
                    "type": "integer",
                    "description": "Quantos dias consultar a partir de data_inicio (1 a 7, padrão: 3).",
                },
                "niveis_preco_ids": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "nivel_preco_id de tudo que a cliente quer fazer junto (ex.: corte e tratamento). Padrão: só corte.",
                },
                "niveis_preco_ids_outras_pessoas": {
                    "type": "array",
                    "items": {"type": "array", "items": {"type": "string"}},
                    "description": "Só quando vêm juntas: uma lista de serviços para cada pessoa além da primeira. A resposta traz um horário por pessoa, na ordem, como '10:00 e 10:30'.",
                },
            },
        },
    },
    {
        "name": "fresha_buscar_cliente",
        "description": "Mostra o cadastro no Fresha de quem está nesta conversa (pelo telefone do WhatsApp).",
        "annotations": {"readOnlyHint": True},
        "inputSchema": {
            "type": "object",
            "properties": {},
        },
    },
    {
        "name": "fresha_meus_agendamentos",
        "description": (
            "Lista os próximos agendamentos de quem está nesta conversa, com o agendamento_id "
            "necessário para remarcar, confirmar ou cancelar."
        ),
        "annotations": {"readOnlyHint": True},
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "fresha_criar_cliente",
        "description": "Cadastra no Fresha quem está nesta conversa, com o telefone do WhatsApp, quando ainda não tem cadastro. Já confere telefone e nome. Só o nome é obrigatório: não segure o agendamento por falta dos outros dados.",
        "annotations": {"readOnlyHint": False},
        "inputSchema": {
            "type": "object",
            "properties": {
                "nome": {"type": "string", "description": "Primeiro nome da cliente."},
                "sobrenome": {"type": "string", "description": "Sobrenome da cliente."},
                "email": {"type": "string", "description": "E-mail opcional."},
                "data_nascimento": {"type": "string", "description": "Opcional. DD/MM/AAAA, como a cliente informou."},
                "outra_pessoa": {"type": "boolean", "description": "true quando o cadastro é de quem vem junto (filha, mãe, irmã, amiga), e não de quem escreve. Fica no mesmo telefone."},
            },
            "required": ["nome"],
        },
    },
    {
        "name": "fresha_agendar",
        "description": (
            "Cria um agendamento real na agenda da Shirley. Antes, consulte fresha_ver_horarios_livres e "
            "confirme data, hora e serviço com a cliente. Horário fora das regras é recusado. "
            "Se ela aceitou uma vaga da lista de espera que o salão ofereceu (\"Vagou um horário…\"), marque exatamente aquele dia, "
            "hora, serviço e profissional; se ela já tinha outro horário para o mesmo serviço, use fresha_remarcar nele."
        ),
        "annotations": {"readOnlyHint": False},
        "inputSchema": {
            "type": "object",
            "properties": {
                "cliente_id": {"type": "string", "description": "ID obtido em fresha_buscar_cliente ou fresha_criar_cliente. Dispensável quando a conversa tem um só cadastro."},
                "niveis_preco_ids": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "nivel_preco_id dos serviços (em fresha_listar_servicos). Mais de um só se começam juntos, como corte e tratamento.",
                },
                "data": {"type": "string", "description": "Data YYYY-MM-DD."},
                "hora": {"type": "string", "description": "Horário HH:MM (ex: '14:30')."},
                "passado_pela_equipe": {"type": "boolean", "description": "true só quando uma pessoa da equipe (Atendente ou Celular no histórico, não você) já ofereceu esse dia e hora nesta conversa."},
            },
            "required": ["niveis_preco_ids", "data", "hora"],
        },
    },
    {
        "name": "fresha_remarcar",
        "description": "Remarca um agendamento da cliente desta conversa, com todos os serviços dele. Horário fora das regras é recusado.",
        "annotations": {"readOnlyHint": False},
        "inputSchema": {
            "type": "object",
            "properties": {
                "agendamento_id": {"type": "string", "description": "ID obtido em fresha_meus_agendamentos."},
                "data": {"type": "string", "description": "Nova data YYYY-MM-DD."},
                "hora": {"type": "string", "description": "Novo horário HH:MM."},
                "passado_pela_equipe": {"type": "boolean", "description": "true só quando uma pessoa da equipe (Atendente ou Celular no histórico, não você) já ofereceu esse dia e hora nesta conversa."},
                "avisar_cliente": {"type": "boolean", "description": "Se a Fresha também envia aviso (padrão: false)."},
            },
            "required": ["agendamento_id", "data", "hora"],
        },
    },
    {
        "name": "fresha_confirmar_ou_cancelar",
        "description": "Confirma presença ('confirmado', que vale para tudo o que esta conversa tem no mesmo dia: se alguém não vem, cancele o dela antes), marca 'nao_confirmado' ou cancela ('cancelar') um agendamento da cliente desta conversa. Cancelar tira todos os serviços do agendamento: se ela quer tirar só um deles, passe para a equipe.",
        "annotations": {"readOnlyHint": False},
        "inputSchema": {
            "type": "object",
            "properties": {
                "agendamento_id": {"type": "string", "description": "ID obtido em fresha_meus_agendamentos."},
                "acao": {
                    "type": "string",
                    "enum": ["confirmado", "nao_confirmado", "cancelar"],
                    "description": "Ação desejada no agendamento.",
                },
                "motivo_cancelamento_id": {"type": "string", "description": "ID opcional do motivo quando acao='cancelar'."},
                "avisar_cliente": {"type": "boolean", "description": "Para cancelamento: enviar aviso da Fresha (padrão: false, pois você já avisa no WhatsApp)."},
            },
            "required": ["agendamento_id", "acao"],
        },
    },
    {
        "name": "fresha_lista_espera",
        "description": "Consulta, inclui ou remove quem está nesta conversa da lista de espera, quando não houver vaga no dia desejado.",
        "annotations": {"readOnlyHint": False},
        "inputSchema": {
            "type": "object",
            "properties": {
                "acao": {"type": "string", "enum": ["listar", "incluir", "remover"]},
                "cliente_id": {"type": "string", "description": "Obrigatório para acao='incluir'."},
                "niveis_preco_ids": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Lista de nivel_preco_id (obrigatório para acao='incluir').",
                },
                "profissional_id": {"type": "string", "description": "ID da profissional ou 'qualquer' (padrão: '2715506')."},
                "data_inicio": {"type": "string", "description": "Data YYYY-MM-DD."},
                "data_fim": {"type": "string", "description": "Data final opcional YYYY-MM-DD."},
                "hora_inicio": {"type": "string", "description": "Opcional HH:MM (ex: '13:00')."},
                "hora_fim": {"type": "string", "description": "Opcional HH:MM (ex: '18:00')."},
                "observacao": {"type": "string", "description": "Preferência da cliente (ex: 'Prefere à tarde')."},
                "espera_id": {"type": "string", "description": "Obrigatório para acao='remover'."},
            },
            "required": ["acao"],
        },
    },
]


def _ferramentas(salao: bool) -> list[dict[str, Any]]:
    """As mesmas ferramentas; no número do salão, com a escolha da profissional."""
    if not salao:
        return TOOLS
    escolha = {
        "type": "string",
        "enum": list(PROFISSIONAIS),
        "description": (
            "Quem atende. Só finalização, tratamento, detox ou penteado: deixe em branco (já vai para a agenda certa), "
            "salvo se a cliente pediu alguém. Nos outros serviços é obrigatório: pergunte a preferência antes."
        ),
    }
    descricoes = {
        "fresha_ver_horarios_livres": (
            "Consulta a agenda real da profissional e retorna os horários livres, já descontando bloqueios, "
            "folgas, horários passados e as regras do salão. Informe os serviços: a duração muda as vagas. "
            "A primeira linha diz o horário mais próximo; se o período pedido estiver cheio, já é o próximo depois dele."
        ),
        "fresha_agendar": (
            "Cria um agendamento real na agenda da profissional. Antes, consulte fresha_ver_horarios_livres com a mesma "
            "profissional e confirme data, hora e serviço com a cliente. Horário fora das regras é recusado. "
            "Se ela aceitou uma vaga da lista de espera que o salão ofereceu (\"Vagou um horário…\"), marque exatamente aquele dia, "
            "hora, serviço e profissional; se ela já tinha outro horário para o mesmo serviço, use fresha_remarcar nele."
        ),
    }
    ferramentas = copy.deepcopy(TOOLS)
    for f in ferramentas:
        f["description"] = descricoes.get(f["name"], f["description"])
        campos = f["inputSchema"]["properties"]
        if f["name"] in descricoes or f["name"] == "fresha_lista_espera":
            campos.pop("profissional_id", None)
            campos["profissional"] = copy.deepcopy(escolha)
        if f["name"] == "fresha_lista_espera":
            campos["profissional"]["enum"].append("qualquer")
        if f["name"] == "fresha_ver_horarios_livres":
            campos["profissional"]["enum"].append(SEM_PREFERENCIA)
            campos["profissional"]["description"] += (
                " Se ela respondeu que não tem preferência, use sem_preferencia: a agenda escolhe quem atendeu ela por último "
                "e a resposta diz o nome para usar em fresha_agendar."
            )
    return ferramentas


def _ler_nascimento(texto: Any) -> Optional[tuple[int, int, Optional[int]]]:
    """Aceita 05/03/1990, 1990-03-05 e 05/03 (sem ano)."""
    s = str(texto or "").strip()
    if not s:
        return None
    m = re.fullmatch(r"(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}))?", s)
    iso = re.fullmatch(r"(\d{4})-(\d{1,2})-(\d{1,2})", s)
    if m:
        dia, mes, ano = int(m[1]), int(m[2]), int(m[3]) if m[3] else None
    elif iso:
        dia, mes, ano = int(iso[3]), int(iso[2]), int(iso[1])
    else:
        raise Recusa("Data de nascimento inválida. Peça no formato DD/MM/AAAA.")
    try:
        valida = date(ano or 2000, mes, dia) < _agora().date() and (ano is None or ano >= 1900)
    except ValueError:
        valida = False
    if not valida:
        raise Recusa("Data de nascimento inválida. Confirme com a cliente (DD/MM/AAAA).")
    return dia, mes, ano


def _sem_acento(texto: str) -> str:
    limpo = unicodedata.normalize("NFKD", texto).encode("ascii", "ignore").decode()
    return " ".join(limpo.lower().split())


def _espera_da_conversa(telefone: Optional[str]) -> list[dict]:
    ids = {c["cliente_id"] for c in _cadastros_da_conversa(telefone)}
    return [e for e in fresha.list_waitlist("REQUESTED") if str(e.get("customerId")) in ids]


def _sem_preferencia(args: dict[str, Any], telefone: Optional[str], horas_da_equipe: frozenset[str]) -> tuple[str, Any]:
    """Horários com quem ela costuma ser atendida; sem histórico, com quem tiver a vaga mais próxima."""
    servicos = _servicos(args, True)
    niveis = [set(map(str, fresha.pricing_level_info(pid)["employeeIds"])) for pid, _, _ in servicos]
    if not niveis:
        raise Recusa("Informe em niveis_preco_ids o serviço que a cliente quer.")
    fazem = [p for p in NOMES if all(p in n for n in niveis)]
    ver = lambda prof: _call_tool(
        "fresha_ver_horarios_livres", {**args, "profissional": NOMES[prof].lower()}, telefone, horas_da_equipe, True
    )
    try:
        cadastros = [c["cliente_id"] for c in _cadastros_da_conversa(telefone)]
    except SessionExpired:
        raise
    except Exception as exc:  # não saber quem ela é não pode impedir a oferta
        log.warning("não li o cadastro para ver o histórico: %s", type(exc).__name__)
        cadastros = []

    prof = _historico.ultima_profissional(cadastros, fazem)
    if prof:
        nome = NOMES[prof]
        como = (
            f"O último atendimento dela foi com a {nome}"
            if _historico.ultima_profissional(cadastros, NOMES) == prof
            else f"Para este serviço, ela já foi atendida pela {nome}"
        )
        texto, dados = ver(prof)
        return f"{como}. Horários com a {nome} (ao agendar, profissional={nome.lower()}):\n{texto}", dados

    # Sem histórico vale a regra de sempre: o que é da Ana vai para ela; o resto, Shirley ou Maju.
    if all(any(p in nome.lower() for p in DA_ANA) for _, nome, _ in servicos):
        candidatas = [ANA_ID]
    else:
        candidatas = [p for p in (SHIRLEY_ID, MAJU_ID) if p in fazem]
    if args.get("niveis_preco_ids_outras_pessoas") and SHIRLEY_ID in candidatas:
        candidatas = [SHIRLEY_ID]  # só ela atende duas ao mesmo tempo
    if not candidatas:
        raise Recusa("Nenhuma das três faz esses serviços juntos. Passe para a equipe.")
    def vaga(resposta: tuple[str, Any]) -> tuple[str, str]:
        proximo = resposta[1]["mais_proximo"] or {"data": "9999", "hora": ""}
        return proximo["data"], proximo["hora"]

    prof, (texto, dados) = min(((p, ver(p)) for p in candidatas), key=lambda item: vaga(item[1]))
    nome = NOMES[prof]
    return f"Sem histórico para este serviço. A vaga mais próxima é com a {nome} (ao agendar, profissional={nome.lower()}):\n{texto}", dados


def _call_tool(
    name: str,
    args: dict[str, Any],
    telefone: Optional[str] = None,
    horas_da_equipe: frozenset[str] = frozenset(),
    salao: bool = False,
) -> tuple[str, Any]:
    """telefone, horas_da_equipe e salao vêm dos cabeçalhos do CRM. Nunca dos argumentos."""
    if name == "fresha_listar_servicos":
        busca = str(args.get("busca") or "").strip().lower()
        svcs = fresha.list_client_services()
        staff_map = NOMES if salao else {str(s["id"]): s["fullName"] for s in fresha.list_staff()}
        filtrados = []
        linhas = []
        for s in svcs:
            cat = s.get("categoryName") or ""
            nome = s.get("name") or ""
            if busca and busca not in nome.lower() and busca not in cat.lower():
                continue
            profs = [staff_map.get(str(eid), str(eid)) for eid in (s.get("employeeIds") or []) if not salao or str(eid) in NOMES]
            levels = s.get("pricingLevels") or []
            filtrados.append({**s, "professionals": profs})
            for pl in levels:
                label = f"{nome} ({pl['name']})" if pl.get("name") else nome
                linhas.append(
                    f"- [{cat}] {label}: {_fmt_brl(pl.get('price'), pl.get('priceType'))} · "
                    f"{_fmt_dur(pl.get('durationSeconds'))} · Profissionais: {', '.join(profs) or 'Equipe'} "
                    f"(nivel_preco_id={pl.get('id')})"
                )
        texto = "\n".join(linhas) if linhas else "Nenhum procedimento encontrado para essa busca."
        return texto, filtrados

    if name == "fresha_listar_profissionais":
        staff = [{"id": i, "fullName": n} for i, n in NOMES.items()] if salao else fresha.list_staff()
        texto = "\n".join(f"- {p['fullName']} (profissional_id={p['id']})" for p in staff)
        return texto, staff

    if name == "fresha_salao_aberto":
        momento = _ler_momento(args["quando"]) if args.get("quando") else _agora()
        # No número do salão, basta uma das agendas estar aberta.
        agendas = [
            _agenda_de(prof, momento.date(), momento.date() + timedelta(days=BUSCA_ABERTURA_DIAS))
            for prof in (NOMES if salao else [SHIRLEY_ID])
        ]
        aberto = lambda m: any(agenda.salao_aberto(m, eventos) for eventos in agendas)
        dia = ""
        if momento.date() > _agora().date():
            manha, tarde = (
                "aberta" if aberto(momento.replace(hour=h, minute=0, second=0, microsecond=0)) else "fechada"
                for h in (10, 15)
            )
            dia = f" Dia {momento.strftime('%d/%m/%Y')}: manhã {manha}, tarde {tarde}."
        if aberto(momento):
            return f"Aberto: há equipe para responder.{dia}", {"aberto": True, "volta": None}
        voltas = [agenda.proxima_abertura(momento, eventos, BUSCA_ABERTURA_DIAS) for eventos in agendas]
        volta = min((v for v in voltas if v), default=None)
        if volta is None:
            return f"Fechado, sem data de volta na agenda. Não prometa data.{dia}", {"aberto": False, "volta": None}
        return (
            f"Fechado. A equipe volta {DIAS_SEMANA_PT[volta.weekday()]}, {volta.strftime('%d/%m/%Y')}.{dia}",
            {"aberto": False, "volta": volta.isoformat(timespec="minutes")},
        )

    if name == "fresha_ver_horarios_livres" and salao and args.get("profissional") == SEM_PREFERENCIA:
        return _sem_preferencia(args, telefone, horas_da_equipe)

    if name == "fresha_ver_horarios_livres":
        agora = _agora()
        inicio = _ler_data(args["data_inicio"]) if args.get("data_inicio") else agora.date()
        inicio = max(inicio, agora.date())
        dias = max(1, min(int(args.get("dias") or 3), 7))
        pedidos = _servicos(args, salao)
        prof = _quem_atende(args, pedidos, salao)
        servicos = [(n, m) for _, n, m in pedidos] or SERVICO_PADRAO
        outras = args.get("niveis_preco_ids_outras_pessoas") or []
        pessoas = [servicos] + [
            [(n, m) for _, n, m in _servicos({"niveis_preco_ids": ids}, salao)] or SERVICO_PADRAO
            for ids in (outras if isinstance(outras, list) else [outras])
        ]
        em_grupo = len(pessoas) > 1
        if em_grupo and prof != SHIRLEY_ID:
            raise Recusa(
                "Essa agenda atende uma cliente por vez. Consulte cada pessoa separadamente e ofereça horários "
                "seguidos ou, se elas aceitarem, profissionais diferentes."
            )
        um = lambda v: v if isinstance(v, str) else f"{', '.join(v[:-1])} e {v[-1]}"
        texto = lambda vagas: (" | " if em_grupo else ", ").join(um(v) for v in vagas) or "sem vaga"
        livres_em = lambda d, eventos: (
            agenda.grupos_do_dia(d, pessoas, eventos, agora)
            if em_grupo
            else (agenda.horarios_do_dia if prof == SHIRLEY_ID else agenda.horarios_uma_por_vez)(d, servicos, eventos, agora)
        )
        rotulo = lambda d: f"{d.strftime('%d/%m/%Y')} ({DIAS_SEMANA_PT[d.weekday()]})"
        primeiro = lambda d, livres: next(({"data": d.isoformat(), "hora": h} for h in livres["manha"] + livres["tarde"]), None)

        eventos = _agenda_de(prof, inicio, inicio + timedelta(days=dias - 1))
        proximo = None
        resumo_dias = []
        linhas = []
        for offset in range(dias):
            d = inicio + timedelta(days=offset)
            livres = livres_em(d, eventos)
            proximo = proximo or primeiro(d, livres)
            resumo_dias.append({"data": d.isoformat(), "dia_label": rotulo(d), **livres})
            if d.weekday() in (0, 6):
                linhas.append(f"• {rotulo(d)}: Fechado")
            elif agenda.dia_fechado(d, eventos):
                linhas.append(f"• {rotulo(d)}: Agenda fechada, sem atendimento (ofereça outro dia)")
            elif not livres["manha"] and not livres["tarde"]:
                linhas.append(f"• {rotulo(d)}: Sem horários livres")
            else:
                linhas.append(f"• {rotulo(d)} → Manhã: {texto(livres['manha'])} / Tarde: {texto(livres['tarde'])}")

        if proximo is None:  # nada no que foi pedido: a resposta já traz a próxima vaga, sem outra consulta
            depois = inicio + timedelta(days=dias)
            eventos = _agenda_de(prof, depois, depois + timedelta(days=BUSCA_ABERTURA_DIAS))
            for offset in range(BUSCA_ABERTURA_DIAS + 1):
                d = depois + timedelta(days=offset)
                proximo = primeiro(d, livres_em(d, eventos))
                if proximo:
                    break
        if proximo:
            linhas.insert(0, f"Mais próximo: {rotulo(date.fromisoformat(proximo['data']))} às {um(proximo['hora'])}")
        else:
            linhas.append(f"Nenhuma vaga nos {BUSCA_ABERTURA_DIAS} dias seguintes: ofereça a lista de espera.")
        if horas_da_equipe:
            linhas.insert(
                0,
                f"A equipe já escreveu nesta conversa: {', '.join(sorted(horas_da_equipe))}. Se foi a oferta de um horário, ele vale "
                "mesmo fora da lista abaixo: não ofereça outro. Com o aceite da cliente, use fresha_agendar com passado_pela_equipe=true.",
            )
        return "\n".join(linhas), {
            "profissional_id": prof, "servicos": [n for n, _ in servicos], "mais_proximo": proximo, "dias": resumo_dias,
        }

    if name == "fresha_buscar_cliente":
        clientes = _cadastros_da_conversa(telefone)
        if not clientes:
            return "Este telefone ainda não tem cadastro. Use fresha_criar_cliente.", []
        return "\n".join(f"- {c['nome']} (cliente_id={c['cliente_id']})" for c in clientes), clientes

    if name == "fresha_meus_agendamentos":
        proximos = _proximos_da_conversa(telefone)
        nomes = {c["cliente_id"]: c["nome"] for c in _cadastros_da_conversa(telefone)}
        para = lambda p: f" para {nomes[p['cliente_id']]}" if len(nomes) > 1 else ""
        if not proximos:
            return f"Nenhum agendamento nos próximos {HORIZONTE_DIAS} dias.", []
        return "\n".join(
            f"- {date.fromisoformat(p['data']).strftime('%d/%m/%Y')} às {p['hora']}: {', '.join(p['servicos'])}{para(p)} "
            f"com {p['profissional']} (agendamento_id={p['agendamento_id']})"
            for p in proximos
        ), proximos

    if name == "fresha_criar_cliente":
        return _criar_cliente(args, telefone)

    if name == "fresha_agendar":
        return _agendar(args, telefone, horas_da_equipe, salao)

    if name == "fresha_remarcar":
        return _remarcar(args, telefone, horas_da_equipe, salao)

    if name == "fresha_confirmar_ou_cancelar":
        acao = str(args.get("acao") or "").strip()
        if acao not in ("confirmado", "nao_confirmado", "cancelar"):
            raise Recusa("Ação inválida. Use confirmado, nao_confirmado ou cancelar.")
        item, proximos = _agendamento_da_conversa(args, telefone, salao, so_confirma=acao == "confirmado")
        aid = item["agendamento_id"]
        if acao == "cancelar":
            res = fresha.cancel(
                aid,
                args.get("motivo_cancelamento_id"),
                bool(args.get("avisar_cliente", False)),
            )
            _esquecer_recente(aid)
            return f"Agendamento {aid} cancelado no Fresha, com tudo o que havia nele: {', '.join(item['servicos'])}.", res
        if acao == "confirmado":
            # O "sim" vale para tudo o que o lembrete citou: a mesma profissional ou, no lembrete único, as três.
            juntas = set(NOMES) if lembra_o_salao(item["data"]) and item["profissional_id"] in NOMES else {item["profissional_id"]}
            do_dia = [p for p in proximos if p["data"] == item["data"] and p["profissional_id"] in juntas]
            for p in do_dia:
                fresha.set_status(p["agendamento_id"], acao)
            horas = ", ".join(sorted({p["hora"] for p in do_dia}))
            return (
                f"Presença confirmada no Fresha: {date.fromisoformat(item['data']).strftime('%d/%m/%Y')} às {horas}.",
                {"agendamento_ids": [p["agendamento_id"] for p in do_dia]},
            )
        res = fresha.set_status(aid, acao)
        return f"Status do agendamento {aid} atualizado para '{acao}'.", res

    if name == "fresha_lista_espera":
        acao = str(args["acao"]).strip()
        if acao == "listar":
            res = _espera_da_conversa(telefone)
            return f"A cliente tem {len(res)} pedido(s) na lista de espera.", res
        if acao == "remover":
            eid = str(args.get("espera_id") or "").strip()
            if eid not in {str(e["waitlistId"]) for e in _espera_da_conversa(telefone)}:
                raise Recusa("Não encontrei esse pedido na lista de espera desta cliente.")
            res = fresha.remove_from_waitlist(eid)
            return f"Entrada {eid} removida da lista de espera.", res
        if acao == "incluir":
            servicos = [str(x) for x in args.get("niveis_preco_ids") or []]
            nomes = [_nivel(s)["serviceName"] for s in servicos]
            for nome in nomes:
                _so_a_equipe_marca(nome, salao)
            if not nomes or any(fresha.is_internal_service(n) for n in nomes):
                raise Recusa("Informe em niveis_preco_ids um serviço da lista fresha_listar_servicos, ou passe para a equipe.")
            if salao:
                qualquer = args.get("profissional") == "qualquer"
                prof_val = None if qualquer else _quem_atende(args, [(i, n.strip(), 0) for i, n in zip(servicos, nomes)], salao)
            else:
                prof = str(args.get("profissional_id") or SHIRLEY_ID).strip()
                prof_val = None if prof == "qualquer" else prof
            d_ini = str(args.get("data_inicio") or _agora().date().isoformat())
            d_fim = str(args.get("data_fim") or d_ini)
            periodo: dict[str, str] = {"fromDate": d_ini, "toDate": d_fim}
            if args.get("hora_inicio") and args.get("hora_fim"):
                hi = str(args["hora_inicio"])
                hf = str(args["hora_fim"])
                periodo["fromTime"] = hi if len(hi) == 8 else f"{hi}:00"
                periodo["toTime"] = hf if len(hf) == 8 else f"{hf}:00"
            res = fresha.add_to_waitlist(
                _cliente_da_conversa(args, telefone),
                servicos,
                prof_val,
                [periodo],
                str(args.get("observacao") or ""),
            )
            return f"Cliente incluída na lista de espera do Fresha ({d_ini} a {d_fim}).", res

    raise ValueError(f"Ferramenta desconhecida: {name}")


@router.post("/mcp", tags=["mcp"])
async def mcp_endpoint(request: Request):
    if not _check_mcp_auth(request):
        return JSONResponse(status_code=401, content={"error": "unauthorized"})

    try:
        payload = await request.json()
    except Exception:
        return JSONResponse(
            status_code=400,
            content={"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}},
        )

    req_id = payload.get("id")
    method = payload.get("method", "")
    params = payload.get("params") or {}

    # Notificações JSON-RPC (sem id)
    if method.startswith("notifications/"):
        return Response(status_code=202)

    if method == "initialize":
        return JSONResponse(
            content={
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "protocolVersion": PROTOCOL_VERSION,
                    "capabilities": {"tools": {}},
                    "serverInfo": {"name": "fresha-atemporal-mcp", "version": "1.0.0"},
                },
            }
        )

    if method == "ping":
        return JSONResponse(content={"jsonrpc": "2.0", "id": req_id, "result": {}})

    salao = (request.headers.get(CABECALHO_AGENDA) or "").strip().lower() == "salao"
    if method == "tools/list":
        return JSONResponse(content={"jsonrpc": "2.0", "id": req_id, "result": {"tools": _ferramentas(salao)}})

    if method == "tools/call":
        tool_name = str(params.get("name") or "")
        tool_args = params.get("arguments") or {}
        try:
            quem = request.headers.get(CABECALHO_TELEFONE)
            if not quem and request.headers.get(CABECALHO_CONTATO):
                quem = f"contato:{request.headers.get(CABECALHO_CONTATO)}"
            horas = frozenset(re.findall(r"\d{2}:\d{2}", request.headers.get(CABECALHO_HORAS_DA_EQUIPE) or ""))
            texto, dados = _call_tool(tool_name, tool_args, quem, horas, salao)
            return JSONResponse(
                content={
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {
                        "content": [{"type": "text", "text": texto}],
                        "structuredContent": dados if isinstance(dados, dict) else {"items": dados},
                        "isError": False,
                    },
                }
            )
        except Recusa as exc:
            return JSONResponse(
                content={
                    "jsonrpc": "2.0",
                    "id": req_id,
                    # A recusa vem sempre antes de gravar: com esta marca o CRM mostra o motivo à IA, que corrige e repete.
                    "result": {
                        "content": [{"type": "text", "text": str(exc)}],
                        "structuredContent": {"nada_gravado": True},
                        "isError": True,
                    },
                }
            )
        except SessionExpired as exc:
            return JSONResponse(
                content={
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {
                        "content": [
                            {
                                "type": "text",
                                "text": f"Sessão da Fresha expirada — avise a equipe para renovar os cookies. ({exc})",
                            }
                        ],
                        "isError": True,
                    },
                }
            )
        except Exception as exc:
            return JSONResponse(
                content={
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {
                        "content": [{"type": "text", "text": f"Erro ao executar {tool_name}: {exc}"}],
                        "isError": True,
                    },
                }
            )

    return JSONResponse(
        content={
            "jsonrpc": "2.0",
            "id": req_id,
            "error": {"code": -32601, "message": f"Method not found: {method}"},
        }
    )
