"""Testes da agenda usada pela IA. Nenhum toca a Fresha: a rede é substituída por dublês.

Rodar da pasta acima de fresha_api:  python -m unittest discover -s fresha_api/tests -t .
"""

import asyncio
import json
import os
import tempfile
import unittest
from datetime import date, datetime, timedelta
from unittest import mock

from fresha_api import _leitura, client
from fresha_api import mcp_endpoint as mcp

SHIRLEY = "2715506"
CORTE, TRAT, MECHAS, FINAL, DETOX = "15409518", "15409515", "15409734", "15409748", "19943183"
MAQUIAGEM = "19377711"
NIVEIS = {
    CORTE: ("Corte de cabelo", 90, [SHIRLEY]),
    TRAT: ("Tratamento", 75, [SHIRLEY]),
    MECHAS: ("Mechas", 300, [SHIRLEY]),
    FINAL: ("Finalização", 60, [SHIRLEY]),
    DETOX: ("Detox ", 150, [SHIRLEY]),
    MAQUIAGEM: ("Maquiagem", 60, ["999"]),
}
FONE_ANA = "5567911112222"
ANA, BIA = "100", "200"
AGORA = datetime(2026, 12, 22, 11, 35)  # terça-feira


def ag(inicio, fim, servico="Corte de cabelo", cliente=BIA, aid=None, prof=SHIRLEY):
    aid = aid or f"{cliente}-{inicio}-{servico}"
    return {
        "bookingId": f"b{aid}", "appointmentId": aid, "start": f"{inicio}:00", "end": f"{fim}:00",
        "customerId": cliente, "serviceName": servico, "employeeId": prof, "employeeName": "Shirley",
        "customerName": "Nome Sigiloso", "customerPhone": "+55 67 98888-7777", "systemStatus": "UNCONFIRMED",
    }


def bloqueio(inicio, fim, titulo="Não agendar"):
    return {"type": "BLOCK", "start": f"{inicio}:00", "end": f"{fim}:00", "title": titulo}


class Base(unittest.TestCase):
    def setUp(self):
        self.eventos = []
        self.f = mock.MagicMock()
        self.f.list_appointments.side_effect = self._listar
        self.f.pricing_level_info.side_effect = self._nivel
        self.f.search_clients.return_value = [
            {"id": ANA, "name": "Ana Teste", "firstName": "Ana", "email": "a@x", "contactNumber": "+55 67 91111-2222"},
            {"id": BIA, "name": "Bia Outra", "firstName": "Bia", "email": "b@x", "contactNumber": "+55 11 91111-2222"},
        ]
        self.f.book_appointment.side_effect = lambda *a, **k: {"appointmentId": f"novo{self.f.book_appointment.call_count}", "warnings": []}
        for alvo, valor in ((("fresha"), self.f), ("_agora", lambda: AGORA)):
            p = mock.patch.object(mcp, alvo, valor)
            p.start()
            self.addCleanup(p.stop)
        self.f.is_internal_service.side_effect = client.is_internal_service
        mcp._recentes.clear()
        mcp._marcados.clear()
        pasta = tempfile.TemporaryDirectory()
        self.addCleanup(pasta.cleanup)
        p = mock.patch.dict(os.environ, {"FRESHA_DADOS_DIR": pasta.name})
        p.start()
        self.addCleanup(p.stop)
        mcp._cadastrados.clear()

    def _listar(self, ini, fim, employee_ids=None, include_blocks=False, **_):
        return [
            e for e in self.eventos
            if ini <= e["start"][:10] <= fim
            and (include_blocks or e.get("type") != "BLOCK")
            and (not employee_ids or e.get("employeeId", SHIRLEY) in employee_ids)
        ]

    def _nivel(self, pid):
        if str(pid) not in NIVEIS:
            raise ValueError("Nível de preço não encontrado")
        n, d, e = NIVEIS[str(pid)]
        return {"serviceName": n, "durationSeconds": d * 60, "price": 1, "employeeIds": e}

    def livres(self, dia, servicos=None):
        args = {"data_inicio": dia, "dias": 1}
        if servicos:
            args["niveis_preco_ids"] = servicos
        d = mcp._call_tool("fresha_ver_horarios_livres", args)[1]["dias"][0]
        return d["manha"] + d["tarde"]

    def agendar(self, dia, hora, servicos=(CORTE,), cliente=ANA, fone=FONE_ANA):
        return mcp._call_tool(
            "fresha_agendar",
            {"cliente_id": cliente, "niveis_preco_ids": list(servicos), "data": dia, "hora": hora},
            fone,
        )

    def recusa(self, trecho, fn, *a, **k):
        with self.assertRaises(mcp.Recusa) as c:
            fn(*a, **k)
        self.assertIn(trecho.lower(), str(c.exception).lower())
        self.f.book_appointment.assert_not_called()
        self.f.reschedule.assert_not_called()
        self.f.cancel.assert_not_called()


class Leitura(unittest.TestCase):
    RESPOSTA = {"dailyCalendarEvents": [{"bookableAsset": {"id": SHIRLEY}, "events": [
        {"start": "2026-12-25T09:00:00", "end": "2026-12-25T18:30:00", "details": {
            "__typename": "PartnersCalendar_CalendarEmployeeBlockedTimeEvent", "title": "Folga"}},
        {"start": "2026-12-25T10:00:00", "end": "2026-12-25T11:30:00", "details": {
            "__typename": "PartnersCalendar_CalendarBookingEvent", "bookingId": "1"}},
    ]}]}

    def test_devolve_bloqueio_so_quando_pedido(self):
        with mock.patch.object(_leitura, "_graphql", return_value=self.RESPOSTA):
            self.assertEqual(len(_leitura.list_appointments("2026-12-25", "2026-12-25", employee_ids=[SHIRLEY])), 1)
            com = _leitura.list_appointments("2026-12-25", "2026-12-25", employee_ids=[SHIRLEY], include_blocks=True)
        self.assertEqual([e["title"] for e in com if e.get("type") == "BLOCK"], ["Folga"])


class HorariosLivres(Base):
    def test_dia_bloqueado_nao_tem_vaga(self):
        self.eventos = [bloqueio("2026-12-25T09:00", "2026-12-25T18:30", None)]
        self.assertEqual(self.livres("2026-12-25"), [])

    def test_corte_pode_comecar_antes_do_bloqueio_mas_nao_dentro(self):
        self.eventos = [bloqueio("2026-12-24T12:00", "2026-12-24T18:30", None)]
        self.assertEqual(self.livres("2026-12-24"), ["09:00", "09:30", "10:00", "10:30", "11:00", "11:30"])

    def test_bloqueio_de_varios_dias(self):
        self.eventos = [bloqueio("2026-12-23T15:00", "2026-12-24T10:00")]
        self.assertEqual(self.livres("2026-12-23")[-1], "14:30")

    def test_hoje_nao_oferece_horario_passado(self):
        self.assertEqual(self.livres("2026-12-22")[0], "13:00")

    def test_domingo_e_segunda_fechados(self):
        self.assertEqual(self.livres("2026-12-27") + self.livres("2026-12-28"), [])

    def test_mechas_so_onde_cabem(self):
        self.assertEqual(self.livres("2026-12-23", [MECHAS]), ["09:00", "09:30", "10:00", "10:30", "13:00", "13:30"])

    def test_mechas_nao_atravessam_bloqueio_mas_atravessam_almoco(self):
        self.eventos = [bloqueio("2026-12-23T16:00", "2026-12-23T18:00")]
        self.assertEqual(self.livres("2026-12-23", [MECHAS]), ["09:00", "09:30", "10:00", "10:30"])
        self.eventos = [bloqueio("2026-12-23T13:00", "2026-12-23T14:00", "Almoço")]
        self.assertEqual(self.livres("2026-12-23", [MECHAS]), ["09:00", "09:30", "10:00", "10:30"])

    def test_servico_longo_nao_passa_do_fim_do_dia(self):
        self.assertEqual(self.livres("2026-12-23", [DETOX])[-1], "16:30")

    def test_corte_puro_fecha_o_horario(self):
        self.eventos = [ag("2026-12-23T14:00", "2026-12-23T15:30")]
        self.assertNotIn("14:00", self.livres("2026-12-23"))
        self.assertIn("14:30", self.livres("2026-12-23"))

    def test_encaixe_quebrado_fecha_os_dois_vizinhos(self):
        self.eventos = [ag("2026-12-23T09:45", "2026-12-23T11:15")]
        self.assertEqual(self.livres("2026-12-23")[:3], ["09:00", "10:30", "11:00"])

    def test_corte_mais_tratamento_da_mesma_cliente_deixa_entrar_outra(self):
        self.eventos = [ag("2026-12-23T14:00", "2026-12-23T15:30"), ag("2026-12-23T14:00", "2026-12-23T15:15", "Tratamento")]
        self.assertIn("14:00", self.livres("2026-12-23"))

    def test_duas_clientes_fecham_o_horario(self):
        self.eventos = [ag("2026-12-23T14:00", "2026-12-23T15:15", "Tratamento", c) for c in ("7", "8")]
        self.assertNotIn("14:00", self.livres("2026-12-23"))

    def test_corte_com_tratamento_entra_junto_de_um_corte(self):
        self.eventos = [ag("2026-12-23T14:00", "2026-12-23T15:30")]
        self.assertIn("14:00", self.livres("2026-12-23", [CORTE, TRAT]))

    def test_limite_de_15_cortes_nao_fecha_tratamento(self):
        self.eventos = [ag("2026-12-23T12:15", "2026-12-23T12:20", cliente=str(i)) for i in range(15)]
        self.assertEqual(self.livres("2026-12-23"), [])
        self.assertIn("16:00", self.livres("2026-12-23", [TRAT]))

    def test_outra_profissional_vai_para_a_equipe(self):
        self.recusa("equipe", mcp._call_tool, "fresha_ver_horarios_livres", {"profissional_id": "999"})


class PausaDepoisDeTresSeguidos(Base):
    """Até 3 atendimentos da Shirley de 30 em 30 min; o próximo só 1 hora depois do início do terceiro."""

    DIA = "2026-12-23"

    def cortes(self, *horas, servico="Corte de cabelo"):
        self.eventos += [ag(f"{self.DIA}T{h}", f"{self.DIA}T{int(h[:2]) + 1:02d}{h[2:]}", servico, cliente=f"c{h}{servico}") for h in horas]

    def test_quarto_corte_so_uma_hora_depois(self):
        self.cortes("09:00", "09:30", "10:00")
        livres = self.livres(self.DIA, [CORTE])
        self.assertNotIn("10:30", livres)
        self.assertIn("11:00", livres)

    def test_marcando_um_por_um_o_dia_sai_no_padrao(self):
        dia = []
        while livres := self.livres(self.DIA, [CORTE]):
            dia.append(livres[0])
            self.cortes(livres[0])
        self.assertEqual(dia, ["09:00", "09:30", "10:00", "11:00", "11:30", "13:00", "13:30", "14:00", "15:00", "15:30", "16:00", "17:00", "17:30"])

    def test_corte_sem_cliente_cadastrada_tambem_conta(self):
        self.cortes("09:00", "09:30", "10:00")
        for ev in self.eventos:
            ev["customerId"] = None
        self.assertNotIn("10:30", self.livres(self.DIA, [CORTE]))

    def test_nao_emenda_duas_sequencias(self):
        self.cortes("09:00", "09:30", "10:30", "11:00")
        self.assertNotIn("10:00", self.livres(self.DIA, [CORTE]))

    def test_nao_entra_antes_de_tres_ja_marcados(self):
        self.cortes("14:00", "14:30", "15:00")
        livres = self.livres(self.DIA, [CORTE])
        self.assertNotIn("13:30", livres)
        self.assertIn("13:00", livres)

    def test_equipe_nao_conta_nem_precisa_de_pausa(self):
        self.cortes("09:00", "09:30", "10:00")
        for servico in (TRAT, FINAL, DETOX):
            self.assertIn("10:30", self.livres(self.DIA, [servico]))
        self.eventos = []
        self.cortes("09:00", "09:30", servico="Tratamento")
        self.cortes("10:00", servico="Finalização")
        self.assertIn("10:30", self.livres(self.DIA, [CORTE]))

    def test_teste_de_mechas_e_avaliacao_sao_da_equipe(self):
        NIVEIS["t"] = ("Teste de mechas", 60, [SHIRLEY])
        self.addCleanup(NIVEIS.pop, "t")
        self.cortes("09:00", "09:30", "10:00")
        self.assertIn("10:30", self.livres(self.DIA, ["t"]))
        self.assertIn("10:00", self.livres(self.DIA, ["t"]))
        self.eventos = []
        self.cortes("09:00", servico="Teste de mechas")
        self.cortes("09:30", servico="Avaliação")
        self.cortes("10:00", servico="Corte de cabelo")
        self.assertIn("09:00", self.livres(self.DIA, [CORTE]))
        self.assertIn("10:30", self.livres(self.DIA, [CORTE]))

    def test_raiz_penteado_e_maquiagem_nao_ocupam_a_shirley(self):
        for servico in ("Coloração Raiz", "Penteado", "Maquiagem"):
            self.eventos = []
            self.cortes("09:00", "09:30", servico=servico)
            self.cortes("10:00")
            livres = self.livres(self.DIA, [CORTE])
            self.assertIn("09:00", livres, servico)
            self.assertIn("10:30", livres, servico)

    def test_coloracao_completa_ocupa_a_shirley(self):
        self.cortes("10:00", servico="Coloração Completa")
        self.assertNotIn("10:00", self.livres(self.DIA, [CORTE]))

    def test_mechas_e_corte_com_tratamento_contam(self):
        self.cortes("09:00", servico="Mechas")
        self.cortes("09:30", "10:00")
        self.assertNotIn("10:30", self.livres(self.DIA, [CORTE]))
        self.assertNotIn("10:30", self.livres(self.DIA, [CORTE, TRAT]))

    def test_dois_tratamentos_cabem_no_mesmo_horario(self):
        self.cortes("10:00", servico="Tratamento")
        self.assertIn("10:00", self.livres(self.DIA, [FINAL]))
        self.assertIn("10:00", self.livres(self.DIA, [TRAT]))

    def test_agendar_tambem_recusa(self):
        self.cortes("09:00", "09:30", "10:00")
        self.recusa("3 atendimentos seguidos", self.agendar, self.DIA, "10:30")
        self.agendar(self.DIA, "11:00")


class Agendar(Base):
    def test_agenda_e_devolve_o_id(self):
        texto, _ = self.agendar("2026-12-23", "14:00")
        self.assertIn("agendamento_id=novo1", texto)
        self.f.book_appointment.assert_called_once_with(ANA, CORTE, SHIRLEY, "2026-12-23", "14:00")

    def test_recusas_de_horario(self):
        self.eventos = [bloqueio("2026-12-25T09:00", "2026-12-25T18:30"), ag("2026-12-23T09:00", "2026-12-23T10:30")]
        for dia, hora, trecho in (
            ("2026-12-25", "14:00", "bloque"), ("2026-12-27", "03:00", "terça a sábado"),
            ("2026-12-22", "09:00", "passou"), ("2026-12-23", "09:00", "ocupado"),
            ("2026-12-23", "12:15", "início"), ("2026-12-23", "14:10", "início"),
            ("2026-12-23", "25:99", "hh:mm"), ("23/12/2026", "14:00", "aaaa-mm-dd"),
        ):
            with self.subTest(dia=dia, hora=hora):
                self.recusa(trecho, self.agendar, dia, hora)

    def test_repeticao_logo_em_seguida_nao_duplica(self):
        self.agendar("2026-12-23", "14:00")
        texto, _ = self.agendar("2026-12-23", "14:00")  # a leitura da Fresha ainda não mostra o primeiro
        self.assertIn("já estava", texto)
        self.assertEqual(self.f.book_appointment.call_count, 1)

    def test_depois_de_cancelar_pode_marcar_de_novo(self):
        self.agendar("2026-12-23", "14:00")
        self.eventos = [ag("2026-12-23T14:00", "2026-12-23T15:30", cliente=ANA, aid="novo1")]
        mcp._call_tool("fresha_confirmar_ou_cancelar", {"agendamento_id": "novo1", "acao": "cancelar"}, FONE_ANA)
        self.eventos = []
        self.agendar("2026-12-23", "14:00")
        self.assertEqual(self.f.book_appointment.call_count, 2)

    def test_mesmo_servico_no_mesmo_dia_e_recusado(self):
        self.eventos = [ag("2026-12-23T09:00", "2026-12-23T10:30", cliente=ANA)]
        self.recusa("já tem", self.agendar, "2026-12-23", "15:00")

    def test_combo_marca_tratamento_primeiro(self):
        self.agendar("2026-12-23", "14:00", (CORTE, TRAT))
        self.assertEqual([c.args[1] for c in self.f.book_appointment.call_args_list], [TRAT, CORTE])

    def test_corte_entra_se_a_propria_cliente_ja_faz_tratamento(self):
        self.eventos = [ag("2026-12-23T14:00", "2026-12-23T15:15", "Tratamento", ANA), ag("2026-12-23T14:00", "2026-12-23T15:30")]
        self.agendar("2026-12-23", "14:00")
        self.f.book_appointment.assert_called_once()

    def test_combo_pela_metade_avisa_a_equipe(self):
        self.f.book_appointment.side_effect = [{"appointmentId": "n1"}, RuntimeError("caiu")]
        with self.assertRaises(mcp.Recusa) as c:
            self.agendar("2026-12-23", "14:00", (CORTE, TRAT))
        self.assertIn("n1", str(c.exception))
        self.assertIn("equipe", str(c.exception))

    def test_cliente_de_outro_telefone_e_recusada(self):
        self.recusa("cadastro", self.agendar, "2026-12-23", "14:00", cliente=BIA)

    def test_sem_telefone_da_conversa_e_recusado(self):
        self.recusa("telefone", self.agendar, "2026-12-23", "14:00", fone=None)

    def test_servico_que_a_shirley_nao_faz(self):
        self.recusa("equipe", self.agendar, "2026-12-23", "14:00", (MAQUIAGEM,))


class DaPropriaCliente(Base):
    def setUp(self):
        super().setUp()
        self.eventos = [
            ag("2026-12-23T14:00", "2026-12-23T15:30", cliente=ANA, aid="A1"),
            ag("2026-12-23T16:00", "2026-12-23T17:30", cliente=BIA, aid="B1"),
            ag("2026-12-22T09:00", "2026-12-22T10:30", cliente=ANA, aid="A0"),
        ]

    def remarcar(self, aid, dia, hora):
        return mcp._call_tool("fresha_remarcar", {"agendamento_id": aid, "data": dia, "hora": hora}, FONE_ANA)

    def test_lista_so_os_proximos_dela(self):
        texto, dados = mcp._call_tool("fresha_meus_agendamentos", {}, FONE_ANA)
        self.assertEqual([a["agendamento_id"] for a in dados], ["A1"])
        self.assertNotIn("Sigiloso", texto + json.dumps(dados))

    def test_busca_devolve_so_o_cadastro_dela_sem_contato(self):
        texto, dados = mcp._call_tool("fresha_buscar_cliente", {"busca": "Bia"}, FONE_ANA)
        self.assertEqual(dados, [{"cliente_id": ANA, "nome": "Ana Teste"}])

    def test_numero_sem_o_nono_digito_e_reconhecido(self):
        self.assertEqual(len(mcp._call_tool("fresha_buscar_cliente", {}, "556711112222")[1]), 1)

    def test_remarca(self):
        self.remarcar("A1", "2026-12-23", "15:00")
        self.f.reschedule.assert_called_once_with("A1", "2026-12-23", "15:00", False)

    def test_remarcar_recusas(self):
        self.recusa("não encontrei", self.remarcar, "B1", "2026-12-23", "15:00")
        self.recusa("não encontrei", self.remarcar, "A0", "2026-12-23", "15:00")
        self.recusa("ocupado", self.remarcar, "A1", "2026-12-23", "16:00")
        self.recusa("já está", self.remarcar, "A1", "2026-12-23", "14:00")

    def test_remarcar_combo_vai_para_a_equipe(self):
        self.eventos.append(ag("2026-12-23T14:00", "2026-12-23T15:15", "Tratamento", ANA, "A2"))
        self.recusa("equipe", self.remarcar, "A1", "2026-12-23", "15:00")

    def test_cancelar_e_confirmar_so_o_dela(self):
        call = lambda aid, acao: mcp._call_tool("fresha_confirmar_ou_cancelar", {"agendamento_id": aid, "acao": acao}, FONE_ANA)
        self.recusa("não encontrei", call, "B1", "cancelar")
        self.recusa("não encontrei", call, "B1", "confirmado")
        self.f.set_status.assert_not_called()
        call("A1", "cancelar")
        self.f.cancel.assert_called_once_with("A1", None, False)

    def test_lista_de_espera_so_a_dela(self):
        self.f.list_waitlist.return_value = [
            {"waitlistId": "w1", "customerId": ANA, "customerPhone": "x"}, {"waitlistId": "w2", "customerId": BIA},
        ]
        espera = lambda **a: mcp._call_tool("fresha_lista_espera", a, FONE_ANA)
        self.assertEqual([e["waitlistId"] for e in espera(acao="listar")[1]], ["w1"])
        self.recusa("não encontrei", espera, acao="remover", espera_id="w2")
        self.f.remove_from_waitlist.assert_not_called()
        self.recusa("cadastro", espera, acao="incluir", cliente_id=BIA, niveis_preco_ids=[CORTE])

    def test_cadastro_usa_o_telefone_da_conversa_e_nao_duplica(self):
        self.f.create_client.return_value = {"id": "300"}
        criar = lambda nome: mcp._call_tool("fresha_criar_cliente", {"nome": nome, "telefone": "+5511900000000"}, FONE_ANA)
        self.assertIn(ANA, criar("Ána")[0])
        self.f.create_client.assert_not_called()
        criar("Clara")
        self.assertEqual(self.f.create_client.call_args.args[3], "+" + FONE_ANA)


class Cadastro(Base):
    def criar(self, **args):
        return mcp._call_tool("fresha_criar_cliente", args, "5567933334444")

    def test_salva_nascimento_em_varios_formatos(self):
        self.f.create_client.return_value = {"id": "300"}
        for texto, esperado in (("05/03/1990", (5, 3, 1990)), ("1990-03-05", (5, 3, 1990)), ("5/3", (5, 3, None)), ("", None)):
            with self.subTest(texto=texto):
                mcp._cadastrados.clear()
                self.criar(nome="Clara", sobrenome="Dias", data_nascimento=texto)
                self.assertEqual(self.f.create_client.call_args.kwargs["birthday"], esperado)

    def test_nascimento_invalido_nao_impede_o_cadastro(self):
        self.f.create_client.return_value = {"id": "300"}
        for i, texto in enumerate(("31/02/1990", "ontem", "01/01/2090")):
            with self.subTest(texto=texto):
                self.criar(nome=f"Clara{i}", data_nascimento=texto)
                self.assertIsNone(self.f.create_client.call_args.kwargs["birthday"])
        self.assertEqual(self.f.create_client.call_count, 3)

    def test_mesmo_nome_em_outro_telefone_cria_e_avisa_sem_dados_do_outro(self):
        self.f.create_client.return_value = {"id": "300"}
        texto, dados = self.criar(nome="ana", sobrenome="Teste")
        self.assertEqual(dados["cliente_id"], "300")
        self.assertIn("equipe", texto)
        self.assertNotIn("91111", texto)
        self.assertNotIn(f"={ANA}", texto)

    def test_so_o_primeiro_nome_igual_nao_impede(self):
        self.f.create_client.return_value = {"id": "300"}
        self.criar(nome="Ana")
        self.f.create_client.assert_called_once()

    def test_envia_nascimento_para_a_fresha(self):
        resposta = mock.MagicMock()
        resposta.json.return_value = {"data": {"id": "1"}}
        with mock.patch.object(_leitura, "SESSION") as s:
            s.post.return_value = resposta
            _leitura.create_client("Clara", birthday=(5, 3, 1990))
        a = s.post.call_args.kwargs["json"]["data"]["attributes"]
        self.assertEqual((a["birthday-day"], a["birthday-month"], a["birthday-year"]), (5, 3, 1990))


class CadastroNaoTravaAgendamento(Base):
    SEM_NOVE = "556781234567"

    def criar(self, fone=SEM_NOVE, **args):
        return mcp._call_tool("fresha_criar_cliente", {"nome": "Clara", **args}, fone)

    def telefones(self):
        return [c.args[3] for c in self.f.create_client.call_args_list]

    def so_sem_numero(self, nome, sobrenome, email, fone, birthday=None):
        if fone:
            raise RuntimeError("422 contact-number")
        return {"id": "300"}

    def test_celular_sem_o_nove_e_salvo_com_o_nove(self):
        self.f.create_client.return_value = {"id": "300"}
        self.criar()
        self.assertEqual(self.telefones(), ["+5567981234567"])

    def test_fixo_e_numero_de_fora_ficam_como_estao(self):
        self.f.create_client.return_value = {"id": "300"}
        self.criar("556733334444")
        self.criar("14155550123")
        self.assertEqual(self.telefones(), ["+556733334444", "+14155550123"])

    def test_numero_recusado_salva_sem_numero_e_agenda(self):
        self.f.create_client.side_effect = self.so_sem_numero
        _, dados = self.criar(data_nascimento="05/03/1990")
        self.assertEqual(self.telefones(), ["+5567981234567", None])
        self.assertEqual(self.f.create_client.call_args.kwargs["birthday"], (5, 3, 1990))
        self.agendar("2026-12-23", "14:00", cliente=dados["cliente_id"], fone=self.SEM_NOVE)
        self.f.book_appointment.assert_called_once()

    def test_cadastro_sem_numero_continua_da_conversa_depois_de_reiniciar(self):
        self.f.create_client.side_effect = self.so_sem_numero
        self.criar()
        mcp._cadastrados.clear()
        self.assertEqual(mcp._call_tool("fresha_buscar_cliente", {}, "5567981234567")[1], [{"cliente_id": "300", "nome": "Clara"}])
        self.assertEqual(mcp._call_tool("fresha_buscar_cliente", {}, "5567900000000")[1], [])

    def test_email_recusado_nao_perde_o_telefone(self):
        def criar(nome, sobrenome, email, fone, birthday=None):
            if email:
                raise RuntimeError("422 email")
            return {"id": "300"}
        self.f.create_client.side_effect = criar
        self.criar(email="ruim")
        self.assertEqual(self.f.create_client.call_args.args[2:4], ("", "+5567981234567"))

    def test_erro_depois_de_gravar_nao_duplica(self):
        def criar(*a, **k):
            self.f.search_clients.return_value = [{"id": "301", "name": "Clara", "contactNumber": "+55 67 98123-4567"}]
            raise RuntimeError("tempo esgotado")
        self.f.create_client.side_effect = criar
        self.assertEqual(self.criar()[1]["cliente_id"], "301")
        self.f.create_client.assert_called_once()

    def test_sessao_expirada_nao_fica_tentando(self):
        self.f.create_client.side_effect = mcp.SessionExpired("x")
        with self.assertRaises(mcp.SessionExpired):
            self.criar()
        self.f.create_client.assert_called_once()

    def test_agenda_logo_apos_cadastrar_mesmo_se_a_busca_atrasar(self):
        self.f.create_client.return_value = {"id": "300"}
        self.criar()
        self.agendar("2026-12-23", "14:00", cliente="300", fone=self.SEM_NOVE)
        self.f.book_appointment.assert_called_once()

    def test_falha_ao_guardar_em_disco_nao_impede(self):
        self.f.create_client.side_effect = self.so_sem_numero
        with mock.patch.dict(os.environ, {"FRESHA_DADOS_DIR": os.path.join(os.environ["FRESHA_DADOS_DIR"], "nao", "existe")}):
            self.assertEqual(self.criar()[1]["cliente_id"], "300")

    def test_contato_sem_telefone_no_whatsapp_tambem_agenda(self):
        self.f.create_client.return_value = {"id": "300"}
        self.criar("contato:abc")
        self.assertEqual(self.telefones(), [None])
        self.agendar("2026-12-23", "14:00", cliente="300", fone="contato:abc")
        with self.assertRaises(mcp.Recusa):
            self.agendar("2026-12-23", "16:00", cliente="300", fone="contato:outro")


class HorarioMaisProximo(Base):
    def ver(self, **args):
        return mcp._call_tool("fresha_ver_horarios_livres", args)

    def test_diz_qual_e_o_mais_proximo(self):
        self.eventos = [bloqueio("2026-12-23T09:00", "2026-12-23T14:00")]
        texto, dados = self.ver(data_inicio="2026-12-23", dias=2)
        self.assertEqual(dados["mais_proximo"], {"data": "2026-12-23", "hora": "14:00"})
        self.assertIn("Mais próximo: 23/12/2026 (quarta-feira) às 14:00", texto)

    def test_dia_cheio_procura_adiante(self):
        self.eventos = [bloqueio(f"2026-12-{d}T09:00", f"2026-12-{d}T19:00") for d in (23, 24, 25, 26)]
        texto, dados = self.ver(data_inicio="2026-12-23", dias=1)
        self.assertEqual(dados["mais_proximo"], {"data": "2026-12-29", "hora": "09:00"})
        self.assertIn("Mais próximo", texto)

    def test_sem_vaga_no_mes_nao_inventa(self):
        dias = [date(2026, 12, 23) + timedelta(days=n) for n in range(60)]
        self.eventos = [bloqueio(f"{d}T00:00", f"{d}T23:00") for d in dias]
        texto, dados = self.ver(data_inicio="2026-12-23", dias=1)
        self.assertIsNone(dados["mais_proximo"])
        self.assertIn("lista de espera", texto)


class TratamentoAniversario(Base):
    def test_so_a_equipe_marca(self):
        self.f.pricing_level_info.side_effect = lambda pid: {
            "serviceName": "Tratamento Aniversário", "durationSeconds": 4500, "price": 1, "employeeIds": [SHIRLEY]
        }
        self.recusa("equipe", self.agendar, "2026-12-23", "10:00", servicos=["77"])
        self.f.book_appointment.assert_not_called()


class PenteadoEMaquiagem(Base):
    """Outra pessoa faz, mas ficam na agenda da Shirley: só a equipe marca."""

    def test_nao_consulta_marca_remarca_nem_entra_na_espera(self):
        for nome in ("Penteado", "Maquiagem"):
            NIVEIS["p"] = (nome, 60, [SHIRLEY])
            self.addCleanup(NIVEIS.pop, "p", None)
            self.recusa("equipe", self.livres, "2026-12-23", ["p"])
            self.recusa("equipe", self.agendar, "2026-12-23", "10:00", ("p",))
            self.recusa("equipe", mcp._call_tool, "fresha_lista_espera", {"acao": "incluir", "niveis_preco_ids": ["p"]}, FONE_ANA)
            self.eventos = [ag("2026-12-23T10:00", "2026-12-23T11:00", nome, ANA, "p1")]
            for tool in ("fresha_remarcar", "fresha_confirmar_ou_cancelar"):
                self.recusa("equipe", mcp._call_tool, tool, {"agendamento_id": "p1", "data": "2026-12-23", "hora": "14:00", "acao": "cancelar"}, FONE_ANA)
        for escrita in (self.f.book_appointment, self.f.add_to_waitlist, self.f.reschedule, self.f.cancel):
            escrita.assert_not_called()


class DuasPessoas(Base):
    """Uma conversa, duas clientes: dois cadastros no mesmo telefone."""

    FONE = "5567933334444"

    def setUp(self):
        super().setUp()
        self.f.create_client.side_effect = lambda *a, **k: {"id": str(300 + self.f.create_client.call_count)}

    def criar(self, **args):
        return mcp._call_tool("fresha_criar_cliente", args, self.FONE)[1]["cliente_id"]

    def pares(self, dia, um, dois):
        args = {"data_inicio": dia, "dias": 1, "niveis_preco_ids": um, "niveis_preco_ids_outras_pessoas": [dois]}
        d = mcp._call_tool("fresha_ver_horarios_livres", args)[1]["dias"][0]
        return [tuple(p) for p in d["manha"] + d["tarde"]]

    def test_dois_cadastros_no_mesmo_telefone_e_dois_agendamentos(self):
        mae, filha = self.criar(nome="Clara", sobrenome="Dias"), self.criar(nome="Lia", sobrenome="Dias", outra_pessoa=True)
        self.assertNotEqual(mae, filha)
        self.assertEqual({c.args[3] for c in self.f.create_client.call_args_list}, {"+" + self.FONE})
        self.agendar("2026-12-23", "10:00", cliente=mae, fone=self.FONE)
        self.eventos.append(ag("2026-12-23T10:00", "2026-12-23T11:30", cliente=mae))
        self.agendar("2026-12-23", "10:30", cliente=filha, fone=self.FONE)
        self.assertEqual([c.args[0] for c in self.f.book_appointment.call_args_list], [mae, filha])

    def test_retorno_manda_avisar_o_que_ficou_agendado(self):
        self.assertIn("Avise a cliente nesta resposta", self.agendar("2026-12-23", "10:00")[0])

    def test_mae_e_filha_com_o_mesmo_primeiro_nome(self):
        mae = self.criar(nome="Maria", sobrenome="Silva")
        filha = self.criar(nome="Maria", sobrenome="Eduarda Silva", outra_pessoa=True)
        self.assertNotEqual(mae, filha)
        self.assertEqual(self.criar(nome="maria", sobrenome="eduarda silva", outra_pessoa=True), filha)
        self.assertEqual(self.f.create_client.call_count, 2)

    def test_erro_ao_cadastrar_a_filha_nao_devolve_a_mae(self):
        mae = self.criar(nome="Maria", sobrenome="Silva")
        self.f.create_client.side_effect = [RuntimeError("caiu"), {"id": "999"}]
        self.assertEqual(self.criar(nome="Maria", sobrenome="Eduarda", outra_pessoa=True), "999")
        self.assertNotEqual(mae, "999")

    def test_sem_dizer_de_quem_e_pede_o_cadastro(self):
        self.criar(nome="Clara")
        self.criar(nome="Lia", outra_pessoa=True)
        self.recusa("mais de um cadastro", self.agendar, "2026-12-23", "10:00", cliente="", fone=self.FONE)

    def test_dois_cortes_saem_com_meia_hora_de_diferenca(self):
        pares = self.pares("2026-12-23", [CORTE], [CORTE])
        self.assertIn(("10:00", "10:30"), pares)
        self.assertNotIn(("10:00", "10:00"), pares)
        self.assertNotIn(("11:30", "13:00"), pares)

    def test_corte_e_tratamento_podem_comecar_juntos(self):
        self.assertIn(("10:00", "10:00"), self.pares("2026-12-23", [CORTE], [TRAT]))

    def test_par_so_aparece_se_as_duas_cabem(self):
        self.eventos = [ag("2026-12-23T10:30", "2026-12-23T12:00"), bloqueio("2026-12-23T13:00", "2026-12-23T19:00")]
        pares = self.pares("2026-12-23", [CORTE], [CORTE])
        self.assertIn(("09:00", "09:30"), pares)
        self.assertNotIn(("10:00", "10:30"), pares)
        self.assertIn(("10:00", "11:00"), pares)

    def test_tres_cortes_saem_de_meia_em_meia_hora(self):
        args = {"data_inicio": "2026-12-23", "dias": 1, "niveis_preco_ids": [CORTE], "niveis_preco_ids_outras_pessoas": [[CORTE], [CORTE]]}
        texto, dados = mcp._call_tool("fresha_ver_horarios_livres", args)
        self.assertIn(["10:00", "10:30", "11:00"], dados["dias"][0]["manha"])
        self.assertNotIn(["11:00", "11:30", "13:00"], dados["dias"][0]["manha"])
        self.assertIn("10:00, 10:30 e 11:00", texto)

    def test_tres_no_mesmo_horario_nao_passa_do_limite(self):
        args = {"data_inicio": "2026-12-23", "dias": 1, "niveis_preco_ids": [TRAT], "niveis_preco_ids_outras_pessoas": [[TRAT], [TRAT]]}
        dias = mcp._call_tool("fresha_ver_horarios_livres", args)[1]["dias"]
        self.assertIn(["10:00", "10:00", "10:30"], dias[0]["manha"])

    def test_lista_diz_de_quem_e_cada_horario(self):
        self.f.search_clients.return_value = [
            {"id": i, "name": n, "contactNumber": "+55 67 93333-4444"} for i, n in (("1", "Clara Dias"), ("2", "Lia Dias"))
        ]
        self.eventos = [ag("2026-12-23T10:00", "2026-12-23T11:30", cliente="1"), ag("2026-12-23T10:30", "2026-12-23T12:00", cliente="2")]
        texto = mcp._call_tool("fresha_meus_agendamentos", {}, self.FONE)[0]
        self.assertRegex(texto, r"10:00: Corte de cabelo para Clara Dias")
        self.assertRegex(texto, r"10:30: Corte de cabelo para Lia Dias")


class SalaoAberto(Base):
    """A agenda manda: bloqueio na hora é salão fechado. Agenda cheia não é."""

    def aberto(self, quando=None):
        return mcp._call_tool("fresha_salao_aberto", {"quando": quando} if quando else {})

    def test_expediente_sem_bloqueio_esta_aberto(self):
        self.assertTrue(self.aberto()[1]["aberto"])
        self.assertTrue(self.aberto("2026-12-23T17:59")[1]["aberto"])

    def test_noite_domingo_e_segunda_fechado(self):
        for quando in ("2026-12-23T18:00", "2026-12-23T08:59", "2026-12-27T14:00", "2026-12-28T14:00"):
            self.assertFalse(self.aberto(quando)[1]["aberto"], quando)

    def test_agenda_cheia_nao_e_fechado(self):
        self.eventos = [ag("2026-12-23T14:00", "2026-12-23T15:30", cliente=c) for c in (ANA, BIA)]
        self.assertTrue(self.aberto("2026-12-23T14:10")[1]["aberto"])

    def test_bloqueio_fecha_e_almoco_nao(self):
        self.eventos = [
            bloqueio("2026-12-23T12:00", "2026-12-23T13:00", "Almoço"),
            bloqueio("2026-12-24T12:00", "2026-12-24T18:30", None),
        ]
        self.assertTrue(self.aberto("2026-12-23T12:30")[1]["aberto"])
        self.assertTrue(self.aberto("2026-12-24T11:59")[1]["aberto"])
        self.assertFalse(self.aberto("2026-12-24T12:00")[1]["aberto"])

    def test_diz_quando_volta_pulando_o_recesso(self):
        self.eventos = [bloqueio(f"2026-12-{d}T09:00", f"2026-12-{d}T18:00", None) for d in (24, 25, 26, 29, 30)]
        texto, dados = self.aberto("2026-12-23T20:00")
        self.assertEqual(dados["volta"], "2026-12-31T09:00")
        self.assertIn("31/12/2026", texto)

    def test_volta_no_mesmo_dia_quando_o_bloqueio_acaba(self):
        self.eventos = [bloqueio("2026-12-23T09:00", "2026-12-23T13:00", "Reunião")]
        self.assertEqual(self.aberto("2026-12-23T10:15")[1]["volta"], "2026-12-23T13:00")

    def test_dia_futuro_diz_como_ficam_a_manha_e_a_tarde(self):
        """Medido em 23/12/2026: só "Fechado" às 15h virou "dia 24 estaremos fechados", com a manhã aberta."""
        self.eventos = [
            bloqueio("2026-12-24T12:00", "2026-12-24T18:30", None),
            bloqueio("2026-12-30T09:00", "2026-12-30T18:00", None),
        ]
        for hora in ("10:00", "15:00"):
            self.assertIn("24/12/2026: manhã aberta, tarde fechada", self.aberto(f"2026-12-24T{hora}")[0])
        self.assertIn("30/12/2026: manhã fechada, tarde fechada", self.aberto("2026-12-30T10:00")[0])
        self.assertNotIn("manhã", self.aberto()[0])

    def test_sem_data_de_volta_nao_inventa(self):
        self.eventos = [bloqueio("2026-12-23T09:00", "2027-06-01T18:00", "Reforma")]
        self.assertIsNone(self.aberto("2026-12-23T10:00")[1]["volta"])

    def test_instante_em_utc_vira_hora_de_campo_grande(self):
        self.assertFalse(self.aberto("2026-12-23T06:30:00.000Z")[1]["aberto"])
        self.assertTrue(self.aberto("2026-12-23T18:30:00.000Z")[1]["aberto"])

    def test_data_invalida_e_recusada(self):
        self.recusa("quando", self.aberto, "amanhã")

    def test_dia_todo_bloqueado_aparece_como_agenda_fechada(self):
        self.eventos = [bloqueio("2026-12-30T09:00", "2026-12-30T18:00", None)]
        texto = mcp._call_tool("fresha_ver_horarios_livres", {"data_inicio": "2026-12-30", "dias": 1})[0]
        self.assertIn("Agenda fechada", texto)
        self.assertNotIn("lista de espera", texto)


class ServicosInternos(Base):
    SERVICOS = [
        {"id": n, "name": n, "employeeIds": [SHIRLEY], "pricingLevels": [{"id": n}]}
        for n in ("Corte de cabelo", "Modelo ", "Mechas - Modelo ", "Finalização - Diária", "Mechas", "Corte Masculino")
    ]

    def test_ficam_fora_da_lista(self):
        with mock.patch.object(client, "list_services", return_value=self.SERVICOS):
            nomes = [s["name"] for s in client.list_client_services()]
        self.assertEqual(nomes, ["Corte de cabelo", "Mechas"])

    def test_nao_podem_ser_agendados_nem_pelo_id(self):
        NIVEIS["m"] = ("Mechas - Modelo ", 240, [SHIRLEY])
        self.addCleanup(NIVEIS.pop, "m")
        self.recusa("equipe", self.agendar, "2026-12-23", "09:00", ("m",))
        NIVEIS["h"] = ("Corte Masculino", 75, [SHIRLEY])
        self.addCleanup(NIVEIS.pop, "h")
        self.recusa("Corte de cabelo", self.agendar, "2026-12-23", "09:00", ("h",))
        self.recusa("equipe", mcp._call_tool, "fresha_lista_espera", {"acao": "incluir", "niveis_preco_ids": ["m"]}, FONE_ANA)
        self.f.add_to_waitlist.assert_not_called()


class HorarioPassadoPelaEquipe(Base):
    """O CRM manda as horas que a equipe escreveu na conversa. A IA só declara; quem prova é o cabeçalho."""

    DIA = "2026-12-26"

    def setUp(self):
        super().setUp()
        # 14:00, 15:00 e 15:30: com 14:30 seriam 4 seguidos.
        self.eventos = [ag(f"{self.DIA}T{h}", f"{self.DIA}T{f}", cliente=c) for h, f, c in (("14:00", "15:30", "1"), ("15:00", "16:30", "2"), ("15:30", "17:00", "3"))]

    def pedir(self, hora="14:30", equipe=("14:30",), servicos=(CORTE, TRAT), dia=None, **extra):
        return mcp._call_tool(
            "fresha_agendar", {"cliente_id": ANA, "niveis_preco_ids": list(servicos), "data": dia or self.DIA, "hora": hora, **extra}, FONE_ANA, frozenset(equipe)
        )

    def test_vale_mesmo_quebrando_o_ritmo(self):
        self.pedir(passado_pela_equipe=True)
        self.assertEqual({c.args[4] for c in self.f.book_appointment.call_args_list}, {"14:30"})

    def test_vale_fora_da_grade_e_acima_do_limite_de_cortes(self):
        self.pedir("12:15", ("12:15",), passado_pela_equipe=True)
        self.assertEqual(self.f.book_appointment.call_count, 2)

    def test_sem_a_equipe_ter_escrito_a_hora_a_regra_continua(self):
        self.recusa("seguidos", self.pedir, equipe=(), passado_pela_equipe=True)
        self.recusa("seguidos", self.pedir, equipe=("10:00",), passado_pela_equipe=True)

    def test_sem_declarar_e_avisada_de_como_marcar(self):
        self.recusa("passado_pela_equipe", self.pedir)

    def test_ocupado_bloqueado_ou_passado_vai_para_a_equipe_sem_outro_horario(self):
        livre = self.eventos
        for eventos, dia, trecho in (
            ([bloqueio(f"{self.DIA}T14:00", f"{self.DIA}T15:00")], None, "bloque"),
            ([ag(f"{self.DIA}T14:30", f"{self.DIA}T16:00")], None, "ocupado"),
            (livre, "2026-12-21", "terça a sábado"),
        ):
            with self.subTest(trecho=trecho):
                self.eventos = eventos
                self.recusa(trecho, self.pedir, servicos=(CORTE,), dia=dia, passado_pela_equipe=True)
                self.recusa("não ofereça outro", self.pedir, servicos=(CORTE,), dia=dia, passado_pela_equipe=True)

    def test_consulta_de_vagas_lembra_o_horario_da_equipe(self):
        pedido = ("fresha_ver_horarios_livres", {"data_inicio": self.DIA, "dias": 1}, FONE_ANA)
        texto, dados = mcp._call_tool(*pedido, frozenset({"14:30"}))
        self.assertIn("14:30", texto.splitlines()[0])
        self.assertNotIn("14:30", dados["dias"][0]["tarde"])
        self.assertNotIn("equipe", mcp._call_tool(*pedido)[0])

    def test_remarcar_tambem_respeita(self):
        self.eventos.append(ag("2026-12-23T10:00", "2026-12-23T11:30", cliente=ANA, aid="a1"))
        args = {"agendamento_id": "a1", "data": self.DIA, "hora": "14:30", "passado_pela_equipe": True}
        self.recusa("seguidos", mcp._call_tool, "fresha_remarcar", args, FONE_ANA)
        mcp._call_tool("fresha_remarcar", args, FONE_ANA, frozenset({"14:30"}))
        self.f.reschedule.assert_called_once()


class Http(Base):
    def chamar(self, headers, name, args):
        class Req:
            def __init__(s): s.headers = headers
            async def json(s): return {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": args}}
        with mock.patch.dict(os.environ, {"API_KEY": "k"}):
            r = asyncio.run(mcp.mcp_endpoint(Req()))
        return json.loads(r.body)["result"]

    def test_telefone_vem_do_cabecalho_do_crm(self):
        r = self.chamar({"x-api-key": "k", "x-deskcomm-contato-telefone": FONE_ANA}, "fresha_buscar_cliente", {})
        self.assertFalse(r["isError"])

    def test_sem_telefone_usa_o_contato_do_crm(self):
        r = self.chamar({"x-api-key": "k", "x-deskcomm-contato-id": "abc"}, "fresha_buscar_cliente", {})
        self.assertFalse(r["isError"])

    def test_hora_da_equipe_so_vale_pelo_cabecalho(self):
        dia = "2026-12-26"
        self.eventos = [ag(f"{dia}T{h}", f"{dia}T18:00", cliente=h) for h in ("14:00", "15:00", "15:30")]
        args = {"niveis_preco_ids": [CORTE], "data": dia, "hora": "14:30", "passado_pela_equipe": True, "x-deskcomm-horas-da-equipe": "14:30"}
        base = {"x-api-key": "k", "x-deskcomm-contato-telefone": FONE_ANA}
        self.assertTrue(self.chamar(base, "fresha_agendar", args)["isError"])
        # O corte de 14:00 e o das 14:30 não disputam o mesmo início.
        self.assertFalse(self.chamar({**base, "x-deskcomm-horas-da-equipe": "10:00,14:30"}, "fresha_agendar", args)["isError"])

    def test_telefone_no_argumento_nao_vale(self):
        r = self.chamar({"x-api-key": "k"}, "fresha_buscar_cliente", {"telefone": FONE_ANA})
        self.assertTrue(r["isError"])


class Visitas(unittest.TestCase):
    """O que o CRM lê para mover o funil: só a chave da cliente, nunca o nome."""

    def test_resume_a_agenda_sem_nome_da_cliente(self):
        linha = {**ag("2026-12-23T09:00", "2026-12-23T10:30", aid="7"), "price": "220.0000"}
        with mock.patch.object(client, "list_appointments", return_value=[linha]):
            r = mcp.visitas("2026-12-23", "2026-12-23")
        self.assertEqual(r, [{
            "agendamento_id": "7", "cliente": "556788887777", "inicio": "2026-12-23T09:00",
            "status": "UNCONFIRMED", "servico": "Corte de cabelo", "preco_centavos": 22000,
        }])

    def test_cadastro_sem_telefone_e_achado_pela_conversa(self):
        linha = {**ag("2026-12-23T09:00", "2026-12-23T10:30", cliente=ANA), "customerPhone": None, "price": None}
        with mock.patch.object(client, "list_appointments", return_value=[linha]), mock.patch.object(
            mcp, "_ler_sem_telefone", return_value={"contato:abc": [{"cliente_id": ANA, "nome": "Ana"}]}
        ):
            r = mcp.visitas("2026-12-23", "2026-12-23")
        self.assertEqual((r[0]["cliente"], r[0]["preco_centavos"]), ("contato:abc", 0))


class ConfirmacaoDeHorario(Base):
    DIA = "2026-12-24"

    def test_uma_linha_por_telefone_com_cada_pessoa_e_so_da_shirley(self):
        self.eventos = [
            ag(f"{self.DIA}T10:30", f"{self.DIA}T11:30", cliente=BIA, aid="2"),
            ag(f"{self.DIA}T10:00", f"{self.DIA}T11:00", cliente=ANA, aid="1"),
            ag(f"{self.DIA}T09:00", f"{self.DIA}T10:00", cliente="300", aid="3", prof="999"),
        ]
        linhas = mcp.a_confirmar(self.DIA)
        self.assertEqual(len(linhas), 1)
        self.assertEqual(linhas[0]["cliente"], "556788887777")
        self.assertEqual(
            [(a["agendamento_id"], a["cliente_id"], a["nome"], a["hora"], a["status"]) for a in linhas[0]["agendamentos"]],
            [("1", ANA, "Nome", "10:00", "UNCONFIRMED"), ("2", BIA, "Nome", "10:30", "UNCONFIRMED")],
        )

    def test_a_rota_que_o_crm_chama_devolve_a_mesma_lista(self):
        self.eventos = [ag(f"{self.DIA}T10:00", f"{self.DIA}T11:00", cliente=ANA, aid="1")]
        from fresha_api import server

        self.assertEqual(server.listar_a_confirmar(date.fromisoformat(self.DIA)), mcp.a_confirmar(self.DIA))

    def test_sem_telefone_usa_a_conversa_guardada_ou_diz_que_falta(self):
        semfone = [{**ag(f"{self.DIA}T10:00", f"{self.DIA}T11:00", cliente=c, aid=c), "customerPhone": None} for c in (ANA, BIA)]
        self.eventos = semfone
        mcp._guardar_sem_telefone("contato:abc", {"cliente_id": ANA, "nome": "Ana"})
        self.assertEqual({l["cliente"] for l in mcp.a_confirmar(self.DIA)}, {"contato:abc", f"sem_telefone:{BIA}"})

    def test_o_sim_da_cliente_confirma_tudo_o_que_ela_tem_no_dia(self):
        self.eventos = [
            ag(f"{self.DIA}T10:00", f"{self.DIA}T11:00", cliente=ANA, aid="1"),
            ag(f"{self.DIA}T10:00", f"{self.DIA}T11:30", "Tratamento", cliente=ANA, aid="2"),
            ag("2026-12-29T10:00", "2026-12-29T11:00", cliente=ANA, aid="3"),
            ag(f"{self.DIA}T14:00", f"{self.DIA}T15:00", cliente=BIA, aid="4"),
        ]
        mcp._call_tool("fresha_confirmar_ou_cancelar", {"agendamento_id": "1", "acao": "confirmado"}, FONE_ANA)
        self.assertEqual(sorted(c.args for c in self.f.set_status.call_args_list), [("1", "confirmado"), ("2", "confirmado")])

    def test_cancelar_continua_so_no_que_foi_pedido(self):
        self.eventos = [
            ag(f"{self.DIA}T10:00", f"{self.DIA}T11:00", cliente=ANA, aid="1"),
            ag(f"{self.DIA}T10:00", f"{self.DIA}T11:30", "Tratamento", cliente=ANA, aid="2"),
        ]
        mcp._call_tool("fresha_confirmar_ou_cancelar", {"agendamento_id": "1", "acao": "cancelar"}, FONE_ANA)
        self.f.cancel.assert_called_once()


MAJU, ANA_P = mcp.MAJU_ID, mcp.ANA_ID
PENTEADO, AVALIACAO = "15409727", "15409814"
NIVEIS_DO_SALAO = {
    CORTE: ("Corte de cabelo", 90, [SHIRLEY, MAJU]),
    TRAT: ("Tratamento", 75, [SHIRLEY, MAJU, ANA_P]),
    MECHAS: ("Mechas", 300, [SHIRLEY, MAJU]),
    FINAL: ("Finalização", 60, [SHIRLEY, MAJU, ANA_P]),
    DETOX: ("Detox ", 150, [SHIRLEY, MAJU, ANA_P]),
    AVALIACAO: ("Avaliação", 30, [SHIRLEY, MAJU]),
    PENTEADO: ("Penteado", 90, [MAJU, ANA_P]),
    MAQUIAGEM: ("Maquiagem", 60, ["999"]),
}


class NumeroDoSalao(Base):
    """O cabeçalho do salão abre as agendas da Maju e da Ana; sem ele, só a da Shirley."""

    DIA = "2026-12-23"

    def setUp(self):
        super().setUp()
        p = mock.patch.dict(NIVEIS, NIVEIS_DO_SALAO)
        p.start()
        self.addCleanup(p.stop)

    def chamar(self, tool, salao=True, **args):
        return mcp._call_tool(tool, args, FONE_ANA, salao=salao)

    def vagas(self, *servicos, **args):
        d = self.chamar("fresha_ver_horarios_livres", data_inicio=self.DIA, dias=1, niveis_preco_ids=list(servicos), **args)[1]
        return d["profissional_id"], d["dias"][0]["manha"] + d["dias"][0]["tarde"]

    def marcar(self, hora, *servicos, **args):
        return self.chamar("fresha_agendar", data=self.DIA, hora=hora, niveis_preco_ids=list(servicos), **args)

    def quem_marcou(self):
        return [(c.args[1], c.args[2]) for c in self.f.book_appointment.call_args_list]

    def test_tratamento_finalizacao_detox_e_penteado_vao_para_a_ana_sem_perguntar(self):
        for servicos in ([TRAT], [FINAL], [DETOX], [PENTEADO], [TRAT, FINAL]):
            self.assertEqual(self.vagas(*servicos)[0], ANA_P)

    def test_corte_mechas_e_avaliacao_pedem_a_preferencia(self):
        for servicos in ([CORTE], [MECHAS], [AVALIACAO], [CORTE, TRAT]):
            self.recusa("preferência entre a Shirley e a Maju", self.vagas, *servicos)
            self.recusa("preferência entre a Shirley e a Maju", self.marcar, "14:00", *servicos)

    def test_a_preferencia_da_cliente_vence(self):
        self.marcar("14:00", TRAT, profissional="maju")
        self.assertEqual(self.quem_marcou(), [(TRAT, MAJU)])

    def test_so_quem_faz_o_servico(self):
        self.recusa("não é feito pela Ana", self.marcar, "14:00", CORTE, profissional="ana")
        self.recusa("não é feito pela Shirley", self.marcar, "14:00", PENTEADO, profissional="shirley")
        self.recusa("inválida", self.marcar, "14:00", CORTE, profissional="vitoria")

    def test_maju_atende_um_corte_atras_do_outro(self):
        self.eventos = [ag(f"{self.DIA}T10:30", f"{self.DIA}T12:00", prof=MAJU)]
        prof, vagas = self.vagas(CORTE, profissional="maju")
        self.assertEqual(prof, MAJU)
        self.assertEqual(vagas[:3], ["09:00", "12:00", "12:30"])
        self.assertEqual(vagas[-1], "17:30")
        self.recusa("ocupado", self.marcar, "11:30", CORTE, profissional="maju")
        self.recusa("ocupado", self.marcar, "09:30", CORTE, profissional="maju")

    def test_oferece_o_instante_em_que_a_anterior_termina(self):
        self.eventos = [ag(f"{self.DIA}T14:15", f"{self.DIA}T15:45", prof=MAJU)]
        self.assertIn("15:45", self.vagas(CORTE, profissional="maju")[1])

    def test_corte_com_tratamento_ocupa_uma_hora_e_meia(self):
        self.eventos = [ag(f"{self.DIA}T15:30", f"{self.DIA}T17:00", prof=MAJU)]
        self.assertIn("14:00", self.vagas(CORTE, TRAT, profissional="maju")[1])
        self.marcar("14:00", CORTE, TRAT, profissional="maju")
        self.assertEqual(self.quem_marcou(), [(TRAT, MAJU), (CORTE, MAJU)])

    def test_meio_dia_e_livre_ate_ter_trava_de_almoco(self):
        self.assertIn("12:00", self.vagas(FINAL)[1])
        self.eventos = [{**bloqueio(f"{self.DIA}T12:00", f"{self.DIA}T13:00", "Almoço"), "employeeId": ANA_P}]
        vagas = self.vagas(FINAL)[1]
        self.assertIn("11:00", vagas)
        self.assertFalse({"11:30", "12:00", "12:30"} & set(vagas))
        self.recusa("bloqueado", self.marcar, "11:30", FINAL)

    def test_a_agenda_de_uma_nao_fecha_a_da_outra(self):
        self.eventos = [{**bloqueio(f"{self.DIA}T09:00", f"{self.DIA}T18:30"), "employeeId": MAJU}]
        self.assertEqual(self.vagas(CORTE, profissional="maju")[1], [])
        self.assertIn("10:00", self.vagas(FINAL)[1])
        self.assertIn("10:00", self.vagas(CORTE, profissional="shirley")[1])

    def test_shirley_segue_as_regras_dela_nos_dois_numeros(self):
        self.eventos = [ag(f"{self.DIA}T10:00", f"{self.DIA}T11:30")]
        do_salao = self.vagas(CORTE, profissional="shirley")[1]
        self.assertEqual(do_salao, self.livres(self.DIA, [CORTE]))
        self.assertIn("10:30", do_salao)
        self.assertNotIn("12:00", do_salao)

    def test_nada_passa_das_19h(self):
        self.assertEqual(self.vagas(MECHAS, profissional="maju")[1][-1], "14:00")
        self.recusa("fim do dia", self.marcar, "18:00", CORTE, profissional="maju")

    def test_encaixe_da_equipe_nao_passa_por_cima_de_outra_cliente(self):
        self.eventos = [ag(f"{self.DIA}T14:00", f"{self.DIA}T15:30", prof=MAJU)]
        with self.assertRaises(mcp.Recusa):
            mcp._call_tool(
                "fresha_agendar",
                {"data": self.DIA, "hora": "15:00", "niveis_preco_ids": [CORTE], "profissional": "maju", "passado_pela_equipe": True},
                FONE_ANA, frozenset({"15:00"}), True,
            )
        self.f.book_appointment.assert_not_called()

    def test_quem_vem_junto_nao_cabe_na_mesma_hora_com_a_maju(self):
        self.recusa("uma cliente por vez", self.vagas, CORTE, profissional="maju", niveis_preco_ids_outras_pessoas=[[CORTE]])

    def test_dois_numeros_nao_ocupam_a_mesma_vaga_enquanto_a_lista_atrasa(self):
        """A lista da Fresha ainda não mostra o que a primeira marcou."""
        self.marcar("14:00", CORTE, profissional="maju")
        fone_bia = "5511911112222"
        with self.assertRaisesRegex(mcp.Recusa, "ocupado"):
            mcp._call_tool(
                "fresha_agendar",
                {"data": self.DIA, "hora": "14:30", "niveis_preco_ids": [CORTE], "profissional": "maju"}, fone_bia, salao=True,
            )
        self.marcar("16:00", CORTE, profissional="shirley")
        with self.assertRaisesRegex(mcp.Recusa, "ocupado"):
            mcp._call_tool("fresha_agendar", {"data": self.DIA, "hora": "16:00", "niveis_preco_ids": [CORTE]}, fone_bia)
        self.assertEqual(self.f.book_appointment.call_count, 2)

    def test_penteado_marca_so_no_numero_do_salao_e_maquiagem_em_nenhum(self):
        self.marcar("14:00", PENTEADO)
        self.assertEqual(self.quem_marcou(), [(PENTEADO, ANA_P)])
        self.f.book_appointment.reset_mock()
        self.recusa("equipe", self.chamar, "fresha_agendar", False, data=self.DIA, hora="15:30", niveis_preco_ids=[PENTEADO])
        self.recusa("equipe", self.marcar, "15:30", MAQUIAGEM)

    def test_numero_da_shirley_nao_alcanca_as_outras(self):
        for args in ({"profissional": "maju"}, {"profissional": "maju", "profissional_id": SHIRLEY}):
            self.f.book_appointment.reset_mock()
            mcp._recentes.clear()
            mcp._marcados.clear()
            self.chamar("fresha_agendar", False, data=self.DIA, hora="14:00", niveis_preco_ids=[CORTE], **args)
            self.assertEqual(self.quem_marcou(), [(CORTE, SHIRLEY)])
        self.f.book_appointment.reset_mock()
        self.eventos = [ag(f"{self.DIA}T14:00", f"{self.DIA}T15:30", cliente=ANA, aid="m1", prof=MAJU)]
        self.recusa("só a agenda da Shirley", self.chamar, "fresha_remarcar", False, agendamento_id="m1", data=self.DIA, hora="16:00")

    def test_remarca_na_agenda_da_propria_profissional(self):
        self.eventos = [
            ag(f"{self.DIA}T14:00", f"{self.DIA}T15:30", cliente=ANA, aid="m1", prof=MAJU),
            ag(f"{self.DIA}T16:00", f"{self.DIA}T17:30", prof=MAJU),
        ]
        self.recusa("ocupado", self.chamar, "fresha_remarcar", agendamento_id="m1", data=self.DIA, hora="15:00")
        self.chamar("fresha_remarcar", agendamento_id="m1", data=self.DIA, hora="14:30")
        self.f.reschedule.assert_called_once()

    def test_salao_aberto_se_uma_delas_atende(self):
        self.eventos = [{**bloqueio("2026-12-22T09:00", "2026-12-22T18:30"), "employeeId": p} for p in (SHIRLEY, MAJU)]
        self.assertTrue(self.chamar("fresha_salao_aberto")[1]["aberto"])
        self.assertFalse(self.chamar("fresha_salao_aberto", False)[1]["aberto"])

    def test_so_o_salao_ve_o_argumento_profissional(self):
        campos = lambda salao: {f["name"]: f["inputSchema"]["properties"] for f in mcp._ferramentas(salao)}
        self.assertIs(mcp._ferramentas(False), mcp.TOOLS)
        self.assertNotIn("profissional", json.dumps(campos(False)["fresha_agendar"]))
        self.assertEqual(campos(True)["fresha_agendar"]["profissional"]["enum"], ["shirley", "maju", "ana"])

    def test_o_cabecalho_decide_e_o_argumento_nao(self):
        def pedir(cabecalho):
            req = mock.MagicMock()
            req.headers = {"x-api-key": "k", **({"x-deskcomm-agenda": cabecalho} if cabecalho else {})}
            corpo = {"id": 1, "method": "tools/call", "params": {"name": "fresha_ver_horarios_livres", "arguments": {
                "data_inicio": self.DIA, "dias": 1, "niveis_preco_ids": [FINAL], "salao": True}}}

            async def corpo_json():
                return corpo

            req.json = corpo_json
            with mock.patch.dict(os.environ, {"API_KEY": "k"}):
                return json.loads(asyncio.run(mcp.mcp_endpoint(req)).body)["result"]["structuredContent"]["profissional_id"]

        self.assertEqual((pedir(None), pedir("shirley"), pedir("salao")), (SHIRLEY, SHIRLEY, ANA_P))


class LembretePorNumero(Base):
    DIA = "2026-12-24"

    def setUp(self):
        super().setUp()
        self.eventos = [
            ag(f"{self.DIA}T10:00", f"{self.DIA}T11:30", cliente=ANA, aid="s1"),
            ag(f"{self.DIA}T12:00", f"{self.DIA}T13:00", "Penteado", cliente=ANA, aid="p1", prof=ANA_P),
            {**ag(f"{self.DIA}T14:00", f"{self.DIA}T15:30", cliente=BIA, aid="m1", prof=MAJU), "customerPhone": "+55 67 97777-6666"},
        ]
        self.eventos[0]["customerPhone"] = self.eventos[1]["customerPhone"] = "+55 67 91111-2222"

    def ligar(self):
        p = mock.patch.dict(os.environ, {"LEMBRETES_DO_SALAO": "ligado"})
        p.start()
        self.addCleanup(p.stop)

    def test_uma_data_liga_so_aquele_dia(self):
        with mock.patch.dict(os.environ, {"LEMBRETES_DO_SALAO": self.DIA}):
            self.assertIn("salao", [l["numero"] for l in mcp.a_confirmar(self.DIA)])
            self.assertFalse(mcp.lembra_o_salao("2020-01-01"))

    def test_desligado_so_a_shirley(self):
        linhas = mcp.a_confirmar(self.DIA)
        self.assertEqual([(l["numero"], [a["agendamento_id"] for a in l["agendamentos"]]) for l in linhas], [("shirley", ["s1"])])

    def test_ligado_quem_tem_shirley_fala_so_com_o_numero_dela(self):
        self.ligar()
        self.assertEqual(
            [(l["numero"], [(a["agendamento_id"], a["profissional"]) for a in l["agendamentos"]]) for l in mcp.a_confirmar(self.DIA)],
            [("shirley", [("s1", "Shirley"), ("p1", "Ana")]), ("salao", [("m1", "Maju")])],
        )

    def test_o_sim_vale_para_todas_so_quando_o_lembrete_cita_todas(self):
        confirmar = lambda aid: mcp._call_tool("fresha_confirmar_ou_cancelar", {"agendamento_id": aid, "acao": "confirmado"}, FONE_ANA)[1]
        self.assertEqual(confirmar("s1")["agendamento_ids"], ["s1"])
        self.recusa("equipe", confirmar, "p1")
        self.ligar()
        self.assertEqual(confirmar("s1")["agendamento_ids"], ["s1", "p1"])
        self.assertEqual(confirmar("p1")["agendamento_ids"], ["s1", "p1"])


if __name__ == "__main__":
    unittest.main()
