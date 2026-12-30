"""
Servidor HTTP para outros sistemas (n8n, Make, CRM, agente de IA) usarem a Fresha.

Rodar (da pasta DeskcommCRM):
    python -m fresha_api.server
Documentação interativa: http://127.0.0.1:8000/docs

Toda chamada precisa do cabeçalho  X-API-Key: <API_KEY do .env>
"""

from __future__ import annotations

import os
import secrets
from datetime import date, time
from typing import Literal, Optional

import requests
from fastapi import Depends, FastAPI, HTTPException, Query, Request, Security
from fastapi.responses import JSONResponse
from fastapi.security import APIKeyHeader
from pydantic import BaseModel, Field, model_validator

from . import _historico
from . import client as fresha
from .config import SessionExpired
from .mcp_endpoint import router as mcp_router
from .mcp_endpoint import (
    NOMES, _agora, a_confirmar, atendidas, fechar_agenda, reabrir_agenda, recusa_do_encaixe, testes_de_mechas, vagas_da_espera, visitas,
)

API_KEY = os.environ.get("API_KEY", "")

app = FastAPI(
    title="Fresha API (não oficial)",
    description="Agenda da Fresha via API. Autenticação: cabeçalho X-API-Key.",
    version="1.0.0",
)
app.include_router(mcp_router)

_key_header = APIKeyHeader(name="X-API-Key", auto_error=False)


def require_key(key: Optional[str] = Security(_key_header)) -> None:
    if not API_KEY:
        raise HTTPException(500, "API_KEY não definida no .env.")
    if not key or not secrets.compare_digest(key, API_KEY):
        raise HTTPException(401, "X-API-Key ausente ou inválida.")


@app.exception_handler(SessionExpired)
async def _session_expired(_: Request, exc: SessionExpired):
    return JSONResponse(status_code=503, content={"erro": "sessao_fresha_expirada", "detalhe": str(exc)})


@app.exception_handler(requests.HTTPError)
async def _fresha_http(_: Request, exc: requests.HTTPError):
    resp = exc.response
    if resp is not None and 400 <= resp.status_code < 500:
        return JSONResponse(
            status_code=422,
            content={"erro": "fresha_recusou", "status_fresha": resp.status_code, "detalhe": resp.text[:800]},
        )
    return JSONResponse(status_code=502, content={"erro": "falha_na_fresha", "detalhe": str(exc)[:500]})


@app.exception_handler(Exception)
async def _generic(_: Request, exc: Exception):
    return JSONResponse(status_code=502, content={"erro": "falha_na_fresha", "detalhe": str(exc)[:500]})


auth = [Depends(require_key)]


# ---------- modelos de entrada ----------

class NovoCliente(BaseModel):
    nome: str
    sobrenome: str = ""
    email: str = ""
    telefone: Optional[str] = Field(None, description="Com DDI, ex.: +5567999990000")


class NovoAgendamento(BaseModel):
    cliente_id: str
    nivel_preco_id: str = Field(..., description="pricingLevels[].id de GET /servicos")
    profissional_id: str
    data: date
    hora: str = Field(..., pattern=r"^\d{2}:\d{2}$", examples=["17:50"])
    duracao_minutos: Optional[int] = Field(None, description="Opcional; padrão = duração do serviço")


class Remarcacao(BaseModel):
    data: date
    hora: str = Field(..., pattern=r"^\d{2}:\d{2}$")
    avisar_cliente: bool = False


class MudancaStatus(BaseModel):
    status: str = Field(..., description="confirmado, nao_confirmado, ausencia ou concluido")


class Cancelamento(BaseModel):
    motivo_id: Optional[str] = Field(None, description="id de GET /motivos-cancelamento")
    avisar_cliente: bool = True


class Fechamento(BaseModel):
    data: date
    de: str = Field("00:00", pattern=r"^\d{2}:\d{2}$")
    ate: str = Field("23:59", pattern=r"^\d{2}:\d{2}$")


class PeriodoEspera(BaseModel):
    data_inicio: date
    data_fim: Optional[date] = Field(None, description="Padrão = data_inicio")
    hora_inicio: Optional[time] = Field(None, description="Sem horas = qualquer horário")
    hora_fim: Optional[time] = None

    @model_validator(mode="after")
    def _conferir(self):
        self.data_fim = self.data_fim or self.data_inicio
        if self.data_fim < self.data_inicio:
            raise ValueError("data_fim é antes de data_inicio.")
        if (self.hora_inicio is None) != (self.hora_fim is None):
            raise ValueError("Informe hora_inicio e hora_fim juntas, ou nenhuma.")
        if self.hora_inicio and self.hora_fim <= self.hora_inicio:
            raise ValueError("hora_fim deve ser depois de hora_inicio.")
        return self


class NovaEspera(BaseModel):
    cliente_id: str
    niveis_preco_ids: list[str] = Field(..., min_length=1, description="pricingLevels[].id de GET /servicos")
    profissional_id: str = Field(
        ..., description="Obrigatório. id de GET /profissionais, ou 'qualquer' se a cliente não tem preferência"
    )
    periodos: list[PeriodoEspera] = Field(..., min_length=1)
    observacao: str = ""


STATUS_ESPERA = {"esperando": "REQUESTED", "agendada": "BOOKED", "vencida": "EXPIRED"}


# ---------- rotas ----------

@app.get("/saude", dependencies=auth, tags=["sistema"])
def saude():
    """Confere se os cookies da Fresha ainda valem."""
    fresha.check_session()
    return {"sessao_fresha": "ok"}


@app.get("/profissionais", dependencies=auth, tags=["cadastros"])
def profissionais():
    return fresha.list_staff()


@app.get("/servicos", dependencies=auth, tags=["cadastros"])
def servicos(internos: bool = False):
    """Serviços oferecidos às clientes. internos=true inclui os de uso interno (ex.: Modelo)."""
    return fresha.list_services() if internos else fresha.list_client_services()


@app.get("/clientes", dependencies=auth, tags=["clientes"])
def buscar_clientes(busca: str, limite: int = 25):
    return fresha.search_clients(busca, limite)


@app.post("/clientes", dependencies=auth, tags=["clientes"], status_code=201)
def criar_cliente(c: NovoCliente):
    return fresha.create_client(c.nome, c.sobrenome, c.email, c.telefone)


@app.get("/agendamentos", dependencies=auth, tags=["agendamentos"])
def listar_agendamentos(inicio: date, fim: Optional[date] = None, profissional_id: Optional[str] = None):
    """Agendamentos ativos (sem cancelados) entre inicio e fim, inclusive."""
    fim = fim or inicio
    if (fim - inicio).days > 31:
        raise HTTPException(400, "Intervalo máximo: 31 dias.")
    ids = [profissional_id] if profissional_id else None
    return fresha.list_appointments(inicio.isoformat(), fim.isoformat(), employee_ids=ids)


@app.get("/visitas", dependencies=auth, tags=["agendamentos"])
def listar_visitas(inicio: date, fim: date):
    """Agenda resumida, com preço e sem nome da cliente, para o CRM mover o funil."""
    if not 0 <= (fim - inicio).days <= 31:
        raise HTTPException(400, "Intervalo máximo: 31 dias.")
    return visitas(inicio.isoformat(), fim.isoformat())


@app.get("/a-confirmar", dependencies=auth, tags=["agendamentos"])
def listar_a_confirmar(dia: date):
    """Agenda do dia, por telefone e com o número que deve falar com cada uma, para a rotina de confirmação de presença do CRM."""
    return a_confirmar(dia.isoformat())


@app.get("/atendidas", dependencies=auth, tags=["agendamentos"])
def listar_atendidas(dia: date):
    """Quem compareceu nesse dia, por telefone, para a pesquisa de satisfação do CRM."""
    return atendidas(dia.isoformat())


@app.get("/testes-de-mechas", dependencies=auth, tags=["agendamentos"])
def listar_testes_de_mechas(desde: date):
    """Testes de mechas já feitos desde esse dia, para a rotina do CRM que cobra o orçamento da equipe."""
    return testes_de_mechas(desde.isoformat())


@app.get("/agendamentos/{agendamento_id}", dependencies=auth, tags=["agendamentos"])
def ver_agendamento(agendamento_id: str):
    return fresha.get_appointment(agendamento_id)


@app.post("/agendamentos", dependencies=auth, tags=["agendamentos"], status_code=201)
def criar_agendamento(a: NovoAgendamento):
    return fresha.book_appointment(
        a.cliente_id, [a.nivel_preco_id], a.profissional_id, a.data.isoformat(), a.hora,
        duration_seconds=a.duracao_minutos * 60 if a.duracao_minutos else None,
    )


@app.patch("/agendamentos/{agendamento_id}/horario", dependencies=auth, tags=["agendamentos"])
def remarcar(agendamento_id: str, r: Remarcacao):
    return fresha.reschedule(agendamento_id, r.data.isoformat(), r.hora, r.avisar_cliente)


@app.post("/agendamentos/{agendamento_id}/status", dependencies=auth, tags=["agendamentos"])
def mudar_status(agendamento_id: str, s: MudancaStatus):
    return fresha.set_status(agendamento_id, s.status)


@app.post("/agendamentos/{agendamento_id}/cancelar", dependencies=auth, tags=["agendamentos"])
def cancelar(agendamento_id: str, c: Cancelamento):
    return fresha.cancel(agendamento_id, c.motivo_id, c.avisar_cliente)


@app.get("/agendamentos/{agendamento_id}/encaixe", dependencies=auth, tags=["agendamentos"])
def conferir_encaixe(agendamento_id: str, dia: date, hora: str = Query(pattern=r"^\d{2}:\d{2}$")):
    """`recusa` nulo = esta cliente da Shirley cabe nesse dia e hora."""
    return {"recusa": recusa_do_encaixe(agendamento_id, dia.isoformat(), hora)}


@app.post("/fechamentos", dependencies=auth, tags=["agendamentos"], status_code=201)
def fechar_periodo(f: Fechamento):
    """Para de oferecer esse período da agenda da Shirley. Não bloqueia na Fresha."""
    fechar_agenda(f.data.isoformat(), f.de, f.ate)
    return {"fechado": True}


@app.delete("/fechamentos", dependencies=auth, tags=["agendamentos"])
def reabrir_dia(dia: date):
    return {"reabertos": reabrir_agenda(dia.isoformat())}


@app.get("/lista-espera", dependencies=auth, tags=["lista de espera"])
def ver_lista_espera(
    status: Literal["esperando", "agendada", "vencida"] = "esperando",
    profissional_id: Optional[str] = None,
    inicio: Optional[date] = None,
    fim: Optional[date] = None,
):
    """Quem está na lista de espera. O filtro por profissional não traz quem aceita qualquer uma."""
    return fresha.list_waitlist(
        STATUS_ESPERA[status],
        from_date=inicio.isoformat() if inicio else None,
        to_date=fim.isoformat() if fim else None,
        employee_id=profissional_id,
    )


@app.get("/vagas-da-espera", dependencies=auth, tags=["lista de espera"])
def listar_vagas_da_espera():
    """Quem espera, por ordem de chegada, com os horários livres que servem para ela, para o CRM avisar."""
    return vagas_da_espera()


@app.post("/lista-espera", dependencies=auth, tags=["lista de espera"], status_code=201)
def incluir_lista_espera(e: NovaEspera):
    if e.profissional_id == "qualquer":
        profissional = None
    elif e.profissional_id in {str(p["id"]) for p in fresha.list_staff()}:
        profissional = e.profissional_id
    else:
        raise HTTPException(422, "profissional_id não existe em GET /profissionais.")
    periodos = []
    for p in e.periodos:
        periodo = {"fromDate": p.data_inicio.isoformat(), "toDate": p.data_fim.isoformat()}
        if p.hora_inicio:
            periodo["fromTime"] = p.hora_inicio.strftime("%H:%M:%S")
            periodo["toTime"] = p.hora_fim.strftime("%H:%M:%S")
        periodos.append(periodo)
    return fresha.add_to_waitlist(e.cliente_id, e.niveis_preco_ids, profissional, periodos, e.observacao)


@app.delete("/lista-espera/{espera_id}", dependencies=auth, tags=["lista de espera"])
def remover_lista_espera(espera_id: str):
    return fresha.remove_from_waitlist(espera_id)


@app.get("/motivos-cancelamento", dependencies=auth, tags=["cadastros"])
def motivos():
    return [{"id": r["id"], "nome": (r.get("attributes") or {}).get("name")} for r in fresha.get_cancellation_reasons()]


@app.get("/status", dependencies=auth, tags=["cadastros"])
def status_disponiveis():
    return fresha.get_status_labels()


if __name__ == "__main__":
    import uvicorn

    _historico.iniciar(list(NOMES), _agora)

    uvicorn.run(
        app,
        host=os.environ.get("HOST", "127.0.0.1"),
        port=int(os.environ.get("PORT", "8000")),
    )
