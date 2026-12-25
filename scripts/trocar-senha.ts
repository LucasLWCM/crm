/**
 * Troca a senha de um usuário do CRM sem depender de e-mail (sem SMTP, o
 * Supabase não permite o modelo de e-mail que este produto precisa).
 *
 * Equivalente, para Windows, de `hostgator-setup-kit/reset-password.sh`.
 * A senha é digitada no terminal, não aparece na tela e nunca vai para log.
 *
 *   pnpm exec tsx --env-file=.env.local --tsconfig tsconfig.json scripts/trocar-senha.ts
 *   … --conferir   faz tudo menos gravar
 */
import { createInterface } from "node:readline";
import { createClient } from "@supabase/supabase-js";

const MINIMO = 12;
const LIMITE_BYTES = 72; // teto do bcrypt
const conferir = process.argv.includes("--conferir");
const escrever = (texto: string) => process.stdout.write(texto);

const rl = createInterface({
  input: process.stdin,
  output: process.stdout,
  terminal: process.stdin.isTTY === true,
});
let oculto = false;
const interno = rl as unknown as { _writeToOutput: (texto: string) => void };
const original = interno._writeToOutput.bind(rl);
interno._writeToOutput = (texto) => {
  if (!oculto) original(texto);
};
const linhas = rl[Symbol.asyncIterator]();

async function perguntar(texto: string, esconder = false): Promise<string> {
  escrever(texto);
  oculto = esconder;
  const { value, done } = await linhas.next();
  oculto = false;
  if (esconder) escrever("\n");
  if (done) throw new Error("Cancelado.");
  return value as string;
}

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const chave = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !chave) throw new Error("Configuração do CRM não encontrada (.env.local).");
  const supabase = createClient(url, chave, { auth: { persistSession: false } });

  const { data, error } = await supabase.auth.admin.listUsers();
  if (error) throw error;
  const usuarios = data.users.filter((u) => u.email);

  escrever("\nDe qual login você quer trocar a senha?\n\n");
  usuarios.forEach((u, i) => escrever(`  ${i + 1}. ${u.email}\n`));
  const numero = (await perguntar("\nDigite o número e aperte Enter: ")).trim();
  const usuario = /^\d+$/.test(numero) ? usuarios[Number(numero) - 1] : undefined;
  if (!usuario) throw new Error("Número inválido. Nada foi alterado.");

  escrever(`\nA senha precisa ter pelo menos ${MINIMO} caracteres. Ela não aparece enquanto você digita.\n`);
  for (;;) {
    const senha = await perguntar("Senha nova: ", true);
    if (senha.length < MINIMO) {
      escrever(`Muito curta: use pelo menos ${MINIMO} caracteres.\n`);
      continue;
    }
    if (Buffer.byteLength(senha) > LIMITE_BYTES) {
      escrever("Muito longa: use uma senha menor.\n");
      continue;
    }
    if ((await perguntar("Repita a senha: ", true)) !== senha) {
      escrever("As duas não são iguais. Tente de novo.\n");
      continue;
    }
    if (conferir) {
      escrever("\nConferência concluída. Nenhuma senha foi alterada.\n");
      return;
    }
    const { error: falha } = await supabase.auth.admin.updateUserById(usuario.id, { password: senha });
    if (falha) {
      escrever(`Não foi aceita: ${falha.message}\n`);
      continue;
    }
    escrever(`\nPronto! Senha trocada para ${usuario.email}.\n`);
    return;
  }
}

main()
  .catch((erro: unknown) => {
    escrever(`\n${erro instanceof Error ? erro.message : "Falha inesperada."}\n`);
    process.exitCode = 1;
  })
  .finally(() => rl.close());
