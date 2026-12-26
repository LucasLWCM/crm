"""
Regras de horário do salão, sem rede: a Shirley (analise/padrao_agenda_shirley.md), que atende em
paralelo com a equipe, e quem atende uma cliente por vez (Maju e Ana).

Uma única função por agenda decide se um horário vale: recusa_do_horario() e recusa_uma_por_vez().
A consulta de vagas, o agendamento e a remarcação usam a mesma, então a IA nunca consegue marcar o
que não seria oferecido.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Optional

MANHA = ["09:00", "09:30", "10:00", "10:30", "11:00", "11:30"]
TARDE = ["13:00", "13:30", "14:00", "14:30", "15:00", "15:30", "16:00", "16:30", "17:00", "17:30"]
INICIOS_MECHAS = ["09:00", "09:30", "10:00", "10:30", "13:00", "13:30"]
FIM_DO_DIA = "19:00"
ABRE, FECHA = "09:00", "18:00"
MAX_CORTES_DIA = 15
MAX_CLIENTES_POR_HORARIO = 2
RITMO = timedelta(minutes=30)
MAX_SEGUIDOS = 3  # atendimentos da Shirley de 30 em 30 min
PAUSA = timedelta(hours=1)  # do início do último da sequência até o próximo
ESPERA_NO_GRUPO = timedelta(hours=1)  # quem vem junto começa no máximo 1h depois da anterior
SERVICO_LONGO_MIN = 90  # acima disso a Shirley volta à cliente no meio do atendimento


def _dt(texto: str) -> datetime:
    return datetime.fromisoformat(str(texto)[:16])


def eh_corte(nome: str) -> bool:
    return "corte" in (nome or "").lower()


def eh_de_outra_pessoa(nome: str) -> bool:
    """Fica na agenda da Shirley, mas quem faz é outra pessoa: só a equipe marca."""
    return any(p in (nome or "").lower() for p in ("penteado", "maquiagem"))


def _eh_da_equipe(nome: str) -> bool:
    return any(p in (nome or "").lower() for p in ("tratamento", "detox", "finaliza", "teste de mechas", "avalia", "coloração raiz")) or eh_de_outra_pessoa(nome)


def _libera_a_shirley(servicos: list[str]) -> bool:
    """A cliente deixa a Shirley livre no início? Sim com tratamento/detox, ou se tudo é da equipe."""
    return any("tratamento" in s.lower() or "detox" in s.lower() for s in servicos) or all(
        _eh_da_equipe(s) for s in servicos
    )


def _dona(ev: dict) -> str:
    return str(ev.get("customerId") or ev.get("appointmentId") or ev.get("bookingId"))


def _eh_almoco(ev: dict) -> bool:
    if ev.get("title") == "Fechado pela gerente":
        return False
    ini, fim = _dt(ev["start"]), _dt(ev["end"])
    return "almo" in (ev.get("title") or "").lower() or (
        ini.hour in (12, 13) and fim - ini <= timedelta(hours=1)
    )


def _seguidos(inicio: datetime, outros: list[datetime]) -> int:
    """Tamanho da sequência da Shirley com `inicio` dentro: inícios a menos de PAUSA um do outro."""
    total = 1
    for lado in (sorted(o for o in outros if o >= inicio), sorted((o for o in outros if o < inicio), reverse=True)):
        anterior = inicio
        for o in lado:
            if abs(o - anterior) >= PAUSA:
                break
            total, anterior = total + 1, o
    return total


def recusa_do_horario(
    dia: date,
    hora: str,
    servicos: list[tuple[str, int]],
    eventos: list[dict],
    agora: datetime,
    cliente_id: Optional[str] = None,
    da_equipe: bool = False,
) -> Optional[str]:
    """Motivo para não atender nesse horário, ou None se pode.

    servicos: [(nome, minutos)] que a cliente quer começar juntos.
    eventos: list_appointments(..., include_blocks=True) da Shirley.
    da_equipe: horário que uma pessoa da equipe já ofereceu. Ela pode quebrar o ritmo (grade, limite
    de cortes, pausa e fim do dia); bloqueio e horário ocupado continuam valendo.
    """
    if dia.weekday() in (0, 6):
        return "O salão atende de terça a sábado."
    inicio = datetime.fromisoformat(f"{dia.isoformat()}T{hora}")
    if inicio <= agora:
        return "Esse horário já passou."

    nomes = [n for n, _ in servicos]
    grade = INICIOS_MECHAS if any("mechas" in n.lower() and "teste" not in n.lower() for n in nomes) else MANHA + TARDE
    if not da_equipe and hora not in grade:
        return f"Não há início desse serviço às {hora}. Inícios possíveis: {', '.join(grade)}."
    if not da_equipe and inicio + timedelta(minutes=max(m for _, m in servicos)) > datetime.fromisoformat(f"{dia.isoformat()}T{FIM_DO_DIA}"):
        return "O serviço passaria do fim do dia."

    for ev in eventos:
        if ev.get("type") != "BLOCK":
            continue
        b_ini, b_fim = _dt(ev["start"]), _dt(ev["end"])
        if b_ini <= inicio < b_fim:
            return "Horário bloqueado na agenda da Shirley."
        if _eh_almoco(ev):
            continue
        for nome, minutos in servicos:
            if minutos > SERVICO_LONGO_MIN and not _eh_da_equipe(nome) and b_ini < inicio + timedelta(minutes=minutos) and inicio < b_fim:
                return "O serviço é longo e pegaria um período bloqueado na agenda da Shirley."

    do_dia = [e for e in eventos if e.get("type") != "BLOCK" and str(e["start"])[:10] == dia.isoformat()]
    if not da_equipe and any(eh_corte(n) for n in nomes) and sum(eh_corte(e.get("serviceName")) for e in do_dia) >= MAX_CORTES_DIA:
        return "A Shirley já está no limite de cortes desse dia."

    vizinhas: dict[str, list[str]] = {}
    for ev in do_dia:
        dona = _dona(ev)
        if abs(_dt(ev["start"]) - inicio) >= RITMO:
            continue
        if dona == str(cliente_id):
            nomes.append(ev.get("serviceName") or "")
        else:
            vizinhas.setdefault(dona, []).append(ev.get("serviceName") or "")
    if len(vizinhas) >= MAX_CLIENTES_POR_HORARIO or any(
        not _libera_a_shirley(nomes) and not _libera_a_shirley(s) for s in vizinhas.values()
    ):
        return "Horário ocupado."
    if not da_equipe and not all(_eh_da_equipe(n) for n, _ in servicos):
        # Por cliente e hora: dois serviços dela no mesmo início são um atendimento só.
        da_shirley = {
            (_dona(e), _dt(e["start"])) for e in do_dia if not _eh_da_equipe(e.get("serviceName")) and _dona(e) != str(cliente_id)
        }
        if _seguidos(inicio, [quando for _, quando in da_shirley]) > MAX_SEGUIDOS:
            return f"A Shirley já tem {MAX_SEGUIDOS} atendimentos seguidos; o próximo começa 1 hora depois do último deles."
    return None


def recusa_uma_por_vez(
    dia: date,
    hora: str,
    servicos: list[tuple[str, int]],
    eventos: list[dict],
    agora: datetime,
    cliente_id: Optional[str] = None,
    da_equipe: bool = False,
) -> Optional[str]:
    """Maju e Ana: a próxima cliente só entra quando a anterior termina.

    Serviços juntos começam no mesmo horário e ocupam o tempo do mais longo. Não há almoço fixo:
    fecha o que estiver bloqueado na agenda dela. da_equipe só dispensa o limite do expediente.
    """
    if dia.weekday() in (0, 6):
        return "O salão atende de terça a sábado."
    inicio = datetime.fromisoformat(f"{dia.isoformat()}T{hora}")
    if inicio <= agora:
        return "Esse horário já passou."
    fim = inicio + timedelta(minutes=max(m for _, m in servicos))
    if not da_equipe and hora < ABRE:
        return f"O atendimento começa às {ABRE}."
    if not da_equipe and fim > datetime.fromisoformat(f"{dia.isoformat()}T{FIM_DO_DIA}"):
        return "O serviço passaria do fim do dia."
    for ev in eventos:
        if not (_dt(ev["start"]) < fim and inicio < _dt(ev["end"])):
            continue
        if ev.get("type") == "BLOCK":
            return "Horário bloqueado na agenda dela."
        if _dona(ev) != str(cliente_id):
            return "Horário ocupado."
    return None


def horarios_uma_por_vez(dia: date, servicos: list[tuple[str, int]], eventos: list[dict], agora: datetime) -> dict:
    """De meia em meia hora, mais o instante em que cada atendimento ou bloqueio do dia termina."""
    meias = {f"{h:02d}:{m:02d}" for h in range(9, 19) for m in (0, 30)}
    fins = {str(ev["end"])[11:16] for ev in eventos if str(ev["end"])[:10] == dia.isoformat()}
    livres = [h for h in sorted(meias | fins) if recusa_uma_por_vez(dia, h, servicos, eventos, agora) is None]
    return {"manha": [h for h in livres if h < "12:00"], "tarde": [h for h in livres if h >= "12:00"]}


def horarios_do_dia(dia: date, servicos: list[tuple[str, int]], eventos: list[dict], agora: datetime) -> dict:
    livre = lambda h: recusa_do_horario(dia, h, servicos, eventos, agora) is None
    return {"manha": [h for h in MANHA if livre(h)], "tarde": [h for h in TARDE if livre(h)]}


def grupos_do_dia(dia: date, pessoas: list[list[tuple[str, int]]], eventos: list[dict], agora: datetime) -> dict:
    """Inícios para quem vem junto, um por pessoa. Cada uma é conferida com as anteriores já marcadas."""
    def grupo(h1: str) -> Optional[list[str]]:
        horas: list[str] = []
        marcados = list(eventos)
        for n, servicos in enumerate(pessoas):
            anterior = _dt(f"{dia.isoformat()}T{horas[-1] if horas else h1}")
            hora = next(
                (
                    h for h in (MANHA + TARDE if horas else [h1])
                    if timedelta(0) <= _dt(f"{dia.isoformat()}T{h}") - anterior <= ESPERA_NO_GRUPO
                    and recusa_do_horario(dia, h, servicos, marcados, agora) is None
                ),
                None,
            )
            if hora is None:
                return None
            horas.append(hora)
            inicio = _dt(f"{dia.isoformat()}T{hora}")
            marcados += [
                {"start": inicio.isoformat(), "end": (inicio + timedelta(minutes=m)).isoformat(), "serviceName": nome, "customerId": f"grupo-{n}"}
                for nome, m in servicos
            ]
        return horas

    return {"manha": [g for h in MANHA if (g := grupo(h))], "tarde": [g for h in TARDE if (g := grupo(h))]}


def salao_aberto(momento: datetime, eventos: list[dict]) -> bool:
    """Há alguém para responder agora? Bloqueio fecha; almoço e agenda cheia, não."""
    if momento.weekday() in (0, 6) or not ABRE <= momento.strftime("%H:%M") < FECHA:
        return False
    return not any(
        ev.get("type") == "BLOCK" and not _eh_almoco(ev) and _dt(ev["start"]) <= momento < _dt(ev["end"])
        for ev in eventos
    )


def proxima_abertura(momento: datetime, eventos: list[dict], dias: int) -> Optional[datetime]:
    """Primeiro instante aberto depois de `momento`, ou None se não houver em `dias` dias."""
    aberturas = [
        datetime.fromisoformat(f"{(momento.date() + timedelta(days=d)).isoformat()}T{ABRE}") for d in range(dias + 1)
    ]
    fins = [_dt(ev["end"]) for ev in eventos if ev.get("type") == "BLOCK"]
    limite = aberturas[-1] + timedelta(days=1)
    return next((c for c in sorted(aberturas + fins) if momento < c < limite and salao_aberto(c, eventos)), None)


def dia_fechado(dia: date, eventos: list[dict]) -> bool:
    """Nenhum início possível: a agenda inteira do dia está bloqueada."""
    blocos = [(_dt(e["start"]), _dt(e["end"])) for e in eventos if e.get("type") == "BLOCK"]
    inicios = [datetime.fromisoformat(f"{dia.isoformat()}T{h}") for h in MANHA + TARDE]
    return all(any(ini <= h < fim for ini, fim in blocos) for h in inicios)
