import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";

/**
 * O endereço principal não tem tela própria: quem tem sessão segue para o
 * painel, e quem não tem cai na tela de entrar.
 *
 * O CRM é de uso interno do salão, então a página que apresentava o produto saiu
 * daqui. A política e os termos continuam públicos em `/legal`. Se um dia o app
 * passar pela verificação do Google (contas ligadas por OAuth), o revisor exige
 * uma página inicial aberta, sem login — ela está no histórico deste arquivo.
 *
 * `getUser()` e nunca `getSession()`: o redirecionamento só vale para sessão que
 * o servidor de autenticação confirmou.
 */
export const dynamic = "force-dynamic";

export default async function HomePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  redirect(user ? "/app" : "/login");
}
