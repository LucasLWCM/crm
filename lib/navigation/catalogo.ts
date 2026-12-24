import type { Role } from "@/lib/auth/types";
import type { ModuloOpcional } from "@/lib/instalacao/modulos";
import type { CapacidadeDaOrganizacao } from "@/lib/organizacao/capacidades";

/**
 * Registro de navegação enxuto — Atemporal Salon.
 *
 * Única fonte de verdade para Sidebar, hubs e paleta ⌘K.
 * Mantém apenas as telas essenciais definidas em docs/PLAN_ATEMPORAL_ENXUTO.md.
 */

export type NavGroupId =
  | "atendimento"
  | "crm"
  | "ia"
  | "canais"
  | "analise"
  | "organizacao"
  | "modulos";

export interface NavGroup {
  id: NavGroupId;
  label: string;
  hub?: { href: string; label: string };
}

export interface NavMetadata {
  agenciaOnly?: boolean;
  href: string;
  label: string;
  description: string;
  icon: string;
  group: NavGroupId;
  section?: string;
  minRole?: Role;
  sidebar?: boolean;
  healthDot?: boolean;
  contador?: "casos" | "fila" | "tarefas";
  modulo?: ModuloOpcional;
  capacidade?: CapacidadeDaOrganizacao;
}

export const NAV_GROUPS: NavGroup[] = [
  { id: "atendimento", label: "Atendimento" },
  { id: "crm", label: "CRM" },
  { id: "ia", label: "Agente de IA", hub: { href: "/app/ai", label: "Ver tudo em IA" } },
  { id: "canais", label: "Canais" },
  { id: "analise", label: "Análise" },
  {
    id: "organizacao",
    label: "Organização",
    hub: { href: "/app/settings", label: "Configurações" },
  },
];

export const GRUPO_NO_RODAPE: NavGroupId = "organizacao";

export function sobeAoMenuLateral(
  d: Pick<NavMetadata, "sidebar" | "group">,
  temEscolhaExplicita: boolean,
): boolean {
  const grupo = NAV_GROUPS.find((g) => g.id === d.group);
  return !!d.sidebar || (!grupo?.hub && temEscolhaExplicita);
}

export const NAV_CATALOG = [
  // ---- Atendimento ----
  {
    href: "/app/inbox",
    label: "Inbox",
    description: "As conversas de WhatsApp, com você e a IA atendendo lado a lado.",
    icon: "Inbox",
    group: "atendimento",
    sidebar: true,
    contador: "fila",
  },
  {
    href: "/app/radar",
    label: "Radar",
    description: "Quem esfriou e ainda está aberto — o que corre risco de morrer sem resposta.",
    icon: "ClockCountdown",
    group: "atendimento",
    sidebar: true,
  },
  {
    href: "/app/templates",
    label: "Respostas rápidas",
    description: "Scripts salvos para responder mais rápido, seus ou da equipe.",
    icon: "FileText",
    group: "atendimento",
    sidebar: true,
  },

  // ---- CRM ----
  {
    href: "/app/kanban",
    label: "Funis",
    description: "Seus funis de atendimento — clique em um para abrir o quadro de clientes.",
    icon: "Kanban",
    group: "crm",
    section: "O dia a dia",
    sidebar: true,
  },
  {
    href: "/app/contacts",
    label: "Contatos",
    description: "As clientes do outro lado da conversa e seu histórico.",
    icon: "Users",
    group: "crm",
    section: "O dia a dia",
    sidebar: true,
  },
  {
    href: "/app/settings/tenant/pipelines",
    label: "Etapas do funil",
    description: "As colunas de cada funil, o vocabulário do negócio e os motivos de perda.",
    icon: "Funnel",
    group: "crm",
    section: "Configurar",
    minRole: "admin",
    sidebar: true,
  },

  // ---- Agente de IA ----
  {
    href: "/app/ai/agents",
    label: "Agentes",
    description: "Quem atende por você: instruções, modelo, ferramentas e publicação.",
    icon: "Robot",
    group: "ia",
    section: "Montar o agente",
    minRole: "manager",
    sidebar: true,
  },
  {
    href: "/app/ai/followups",
    label: "Follow-ups",
    description: "Como o agente retoma uma conversa que esfriou, para nenhuma morrer no silêncio.",
    icon: "ClockCounterClockwise",
    group: "ia",
    section: "Montar o agente",
    minRole: "manager",
    sidebar: true,
  },
  {
    href: "/app/ai/knowledge/sources",
    label: "Conhecimento",
    description: "Os materiais que o agente consulta antes de responder sobre o seu negócio.",
    icon: "BookOpen",
    group: "ia",
    section: "Ensinar o agente",
    minRole: "manager",
    sidebar: true,
  },
  {
    href: "/app/ai/skills",
    label: "Skills",
    description: "As ações que o agente pode executar sozinho durante o atendimento.",
    icon: "PuzzlePiece",
    group: "ia",
    section: "Ensinar o agente",
    minRole: "manager",
  },
  {
    href: "/app/ai/credentials",
    label: "Credenciais",
    description: "A chave do provedor de IA que os agentes usam para pensar.",
    icon: "Key",
    group: "ia",
    section: "Provedores e custos",
    minRole: "admin",
    sidebar: true,
  },
  {
    href: "/app/ai/providers",
    label: "Provedores",
    description: "Escolha qual inteligência atende cada parte do sistema.",
    icon: "Brain",
    group: "ia",
    section: "Provedores e custos",
    minRole: "admin",
    sidebar: true,
  },
  {
    href: "/app/ai/usage",
    label: "Uso e orçamento",
    description: "Quanto a IA consumiu e qual é o teto de gasto do mês.",
    icon: "Gauge",
    group: "ia",
    section: "Provedores e custos",
    minRole: "admin",
  },

  // ---- Canais ----
  {
    href: "/app/connections",
    label: "Conexões",
    description: "Seus números de WhatsApp: por QR ou canal oficial da Meta, com saúde e reconexão.",
    icon: "Plugs",
    group: "canais",
    minRole: "admin",
    sidebar: true,
    healthDot: true,
  },
  {
    href: "/app/webhooks",
    label: "Webhooks",
    description: "Automações e integração com outros sistemas.",
    icon: "WebhooksLogo",
    group: "canais",
    minRole: "manager",
    sidebar: true,
  },

  // ---- Análise ----
  {
    href: "/app/metrics",
    label: "Desempenho",
    description: "Funil, atendimento e desempenho do período.",
    icon: "ChartBar",
    group: "analise",
    section: "Os números do período",
    sidebar: true,
  },

  // ---- Organização (rodapé fixo → Configurações) ----
  {
    href: "/app/settings/profile",
    label: "Perfil",
    description: "Seu nome, idioma, fuso horário e avatar.",
    icon: "UserCircle",
    group: "organizacao",
    section: "Sua conta",
  },
  {
    href: "/app/settings/security",
    label: "Segurança",
    description: "Verificação em duas etapas, códigos de recuperação e sessões.",
    icon: "ShieldCheck",
    group: "organizacao",
    section: "Sua conta",
  },
  {
    href: "/app/settings/notifications",
    label: "Notificações",
    description: "Por onde e sobre o quê você quer ser avisado.",
    icon: "Bell",
    group: "organizacao",
    section: "Sua conta",
  },
  {
    href: "/app/settings/aplicativo",
    label: "Instalar o aplicativo",
    description: "Instale o sistema como aplicativo, no celular ou no computador.",
    icon: "DeviceMobile",
    group: "organizacao",
    section: "Sua conta",
  },
  {
    href: "/app/team",
    label: "Equipe",
    description: "Quem trabalha aqui, com qual papel e quanta conversa cada um aguenta.",
    icon: "UsersThree",
    group: "organizacao",
    section: "Sua empresa",
    minRole: "manager",
  },
  {
    href: "/app/settings/tenant",
    label: "Organização",
    description: "Dados da empresa e preferências da interface.",
    icon: "Buildings",
    group: "organizacao",
    section: "Sua empresa",
    minRole: "admin",
  },
  {
    href: "/app/settings/conversoes",
    label: "Conversões",
    description: "Avisar o Facebook de quem agendou e de quanto cada cliente gastou.",
    icon: "ChartLineUp",
    group: "organizacao",
    section: "Sua empresa",
    // O token daqui grava na conta de anúncios da empresa.
    minRole: "admin",
  },
  {
    href: "/app/settings/tags",
    label: "Tags",
    description: "Etiquetas para organizar clientes e conversas.",
    icon: "Tag",
    group: "organizacao",
    section: "Sua empresa",
    minRole: "manager",
  },
  {
    href: "/app/settings/materiais",
    label: "Materiais da empresa",
    description: "Tabela de preços, fotos ou vídeos que a IA envia na conversa.",
    icon: "PaperPlaneTilt",
    group: "organizacao",
    section: "Sua empresa",
    minRole: "manager",
  },
  {
    href: "/app/settings/marca",
    label: "Marca",
    description: "O nome e a cor que sua empresa mostra dentro do sistema.",
    icon: "PaintBrush",
    group: "organizacao",
    section: "Sua empresa",
    minRole: "admin",
  },
  {
    href: "/app/settings/aparencia",
    label: "Aparência",
    description: "O estilo visual do sistema: fundo, menu, tipografia e densidade.",
    icon: "Palette",
    group: "organizacao",
    section: "Sua empresa",
    minRole: "admin",
  },
  {
    href: "/app/settings/servidor-mcp-externo",
    label: "Servidor MCP externo",
    description: "Conecte um sistema externo (ex.: agenda Fresha) para a IA consultar.",
    icon: "PlugsConnected",
    group: "organizacao",
    section: "Integrações",
    minRole: "admin",
  },
  {
    href: "/app/settings/api-tokens",
    label: "API Tokens",
    description: "Chaves para outro sistema conversar com o seu CRM.",
    icon: "Key",
    group: "organizacao",
    section: "Integrações",
    minRole: "admin",
  },
] as const satisfies readonly NavMetadata[];

export type NavDestinationId = (typeof NAV_CATALOG)[number]["href"];
