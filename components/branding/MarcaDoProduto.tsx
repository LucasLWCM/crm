import { cn } from "@/lib/utils";

/**
 * Marca do produto — Auto AI CRM (identidade visual Atemporal Salon).
 * Emblema geométrico minimalista + tipografia limpa que segue o tema claro/escuro
 * e a cor de destaque configurada pela organização.
 */

type Props = {
  readonly nome: string;
  readonly className?: string;
  readonly decorativo?: boolean;
};

const SIMBOLO_CLARO_ESCURO = "fill-[#506d48] dark:fill-[#82a077]";
const NOME_CLARO_ESCURO = "fill-[#1c1a16] dark:fill-[#f5f4ef]";
const SUFIXO_CLARO_ESCURO = "fill-[#5d594f] dark:fill-[#8e8b7f]";

export const CLASSES_DE_COR = {
  simbolo: SIMBOLO_CLARO_ESCURO,
  nome: NOME_CLARO_ESCURO,
  sufixo: SUFIXO_CLARO_ESCURO,
} as const;

function acessibilidade(nome: string, decorativo: boolean) {
  return decorativo
    ? ({ "aria-hidden": true } as const)
    : ({ role: "img", "aria-label": nome } as const);
}

/** Emblema minimalista (A estilizado com centelha IA) para barra recolhida e ícones. */
export function SimboloDoProduto({ nome, className, decorativo = false }: Props) {
  return (
    <svg
      viewBox="0 0 32 32"
      className={cn("shrink-0", className)}
      {...acessibilidade(nome, decorativo)}
    >
      <g data-marca-parte="simbolo" className={SIMBOLO_CLARO_ESCURO}>
        <rect x="2" y="2" width="28" height="28" rx="8" fillOpacity="0.14" />
        <path d="M16 7.5L9.5 23.5H12.7L14.1 19.8H17.9L19.3 23.5H22.5L16 7.5ZM15.1 17.1L16 14.4L16.9 17.1H15.1Z" />
        <circle cx="23.5" cy="8.5" r="2.1" />
      </g>
    </svg>
  );
}

/** Logotipo completo — emblema + Auto AI CRM — para a barra lateral e tela de login. */
export function LogotipoDoProduto({ nome, className, decorativo = false }: Props) {
  return (
    <span
      className={cn("inline-flex items-center gap-2.5 select-none", className)}
      {...acessibilidade(nome, decorativo)}
    >
      <SimboloDoProduto nome={nome} decorativo className="h-7 w-7" />
      <span className="flex items-baseline gap-1.5 tracking-tight">
        <span className="text-[15px] font-semibold text-foreground">Auto AI</span>
        <span className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
          CRM
        </span>
      </span>
    </span>
  );
}
