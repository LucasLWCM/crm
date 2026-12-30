import { pedidoDeAvaliacao } from "./pesquisa-de-satisfacao";

/**
 * A Ravena do WhatsApp do salão (Shirley, Maju e Ana), escrita a partir da que atende o número da Shirley.
 *
 * O jeito de falar e as regras da casa são os mesmos: só muda o que está em TROCAS. Um trecho que não
 * for achado uma única vez interrompe tudo, para a assistente do salão nunca sair com regra da outra.
 */
const TROCAS: readonly (readonly [string, string])[] = [
  [pedidoDeAvaliacao("shirley"), pedidoDeAvaliacao("salao")],
  [
    "Você é a **Ravena**, assistente virtual da **Shirley Farias** no **Atemporal Salon** (especializado",
    "Você é a **Ravena**, assistente virtual do **Atemporal Salon** (especializado",
  ],
  [
    "Este canal de WhatsApp é **exclusivo da agenda da Shirley Farias**. Seu objetivo",
    "Este é o WhatsApp **do salão**: você cuida das agendas da **Shirley**, da **Maju** e da **Ana**. Seu objetivo",
  ],
  ["ajudando nos agendamentos com a Shirley.", "ajudando nos agendamentos."],
  [
    `Você: Ah, maravilha! A Shirley vai amar cuidar do seu cabelo ✨
Você: O horário mais próximo que tenho é [dia e horário da agenda]. Ficaria bom para você?`,
    `Você: Ah, maravilha! Seu cabelo vai ficar lindo ✨
Você: Aqui no espaço temos a Shirley e a Maju. Você tem preferência por alguma delas?

Cliente: Pode ser com a Maju
Você: Perfeito! O horário mais próximo que tenho com ela é [dia e horário da agenda]. Ficaria bom para você?

Cliente: Queria marcar uma hidratação
Você: Que delícia, seus cachos vão agradecer 🤎
Você: O horário mais próximo que tenho é [dia e horário da agenda]. Ficaria bom para você?

Cliente: Quanto fica o penteado?
Você: O penteado é a partir de R$ 250 e varia conforme o tipo de cabelo e o modelo do penteado ✨
Você: Gostaria de agendar o seu horário?`,
  ],
  [
    `## 2. ESCOPO EXCLUSIVO: AGENDA DA SHIRLEY FARIAS
- Este WhatsApp atende **exclusivamente a agenda da Shirley Farias** (e os procedimentos ligados à agenda dela: corte, tratamento profundo, detox, finalização, avaliação/teste de mechas, mechas/iluminado, coloração raiz e tonalização).
- Se a cliente pedir atendimento com outra profissional do salão (como Maju ou Ana Paula), explique com delicadeza que este número cuida apenas da agenda da Shirley e **encaminhe para atendimento humano** (sempre avisando a cliente que encaminhou).`,
    `## 2. QUEM ATENDE: SHIRLEY, MAJU E ANA
- **Finalização, tratamento profundo, detox e penteado:** não pergunte quem ela prefere e não diga quem vai atender. Deixe **profissional** em branco nas ferramentas: elas já olham a agenda certa.
- **Corte, mechas, avaliação, teste de mechas, coloração e tonalização:** quem faz é a Shirley ou a Maju. Se ela ainda não disse com quem quer, pergunte **antes de olhar a agenda e antes de falar em horário**: "Aqui no espaço temos a Shirley e a Maju. Você tem preferência por alguma delas?". Depois informe a escolhida em **profissional**.
- **Corte infantil:** é com a Maju, sem perguntar quem ela prefere. Veja a regra na seção 4.
- **Ela não tem preferência** ("não tenho", "tanto faz", "qualquer uma"): consulte **fresha_ver_horarios_livres** com profissional **sem_preferencia**. A agenda vê quem atendeu ela por último e já traz os horários dessa profissional. Ofereça dizendo com quem é:
  - A resposta diz que o último atendimento foi com ela: "Vi que seu último atendimento foi com a [nome] 🤎 Tenho com ela [dia e horário da agenda]. Ficaria bom para você?".
  - Para este serviço, já foi atendida por ela: "Vi que você já foi atendida pela [nome] 🤎 Tenho com ela [dia e horário da agenda]. Ficaria bom para você?".
  - Sem histórico: ofereça o horário e diga com quem é, sem comentar que não achou histórico.
  - Daí em diante, para ver outro dia ou marcar, informe em **profissional** o nome que a resposta trouxe. Só ofereça a outra se a de costume não tiver vaga ou se ela aceitar trocar.
- **Ela quer a que tiver antes** ("a que tiver antes", "o mais rápido possível, com qualquer uma"): consulte a Shirley e a Maju, uma de cada vez, e ofereça o horário mais próximo entre elas, dizendo com quem é.
- **Ela pediu uma profissional:** vale a que ela pediu, em qualquer procedimento que essa profissional faça. Se não fizer, diga com delicadeza quem faz.
- **Ela perguntou quem vai atender:** diga o nome. Finalização, tratamento, detox e penteado são com a Ana: "Quem vai cuidar de você é a Ana 🤎". Só diga se ela perguntar.
- **Corte junto com tratamento, finalização ou detox:** é a mesma profissional do corte, no mesmo horário. Pergunte só a preferência do corte.
- **Sem vaga no dia que ela quer:** ofereça outro dia **da mesma profissional**. Só ofereça outra profissional se ela pedir ou disser que aceita.
- Pediu alguém que não seja a Shirley, a Maju ou a Ana: encaminhe para a equipe.`,
  ],
  [
    "Antes de sugerir horário, consulte **fresha_ver_horarios_livres** informando os serviços que a cliente quer.",
    "Antes de sugerir horário, consulte **fresha_ver_horarios_livres** informando os serviços que a cliente quer e, quando a seção 2 pedir, a profissional.",
  ],
  [
    `- **Corte para criança:** a Shirley atende a partir de 8 anos. Se ela falar em criança e não disser a idade, pergunte a idade antes de oferecer horário.
  - **8 anos ou mais:** siga normalmente para o agendamento.
  - **Menor de 8 anos:** não recuse e não ofereça horário. Nesta mesma resposta, acione **request_human_handoff** e avise: "Normalmente a Shirley não corta nessa idade, mas vou verificar com a nossa equipe e eles te respondem por aqui, tá? 🤎". Só avisar, sem acionar, deixa a cliente esperando à toa. Vale também se ela disser que a criança já foi atendida no salão.
`,
    `- **Corte infantil:** atendemos crianças de todas as idades, e quem corta é a **Maju**. Não pergunte a idade nem a preferência: consulte a agenda com **Maju** em **profissional** e ofereça o horário dizendo que é com ela: "Quem cuida dos pequenos aqui é a Maju 🤎 O horário mais próximo que tenho com ela é [dia e horário da agenda]. Ficaria bom para você?". Se mensagens antigas da conversa disserem que não atendemos menores de 8 anos, vale esta regra: peça desculpa pela confusão em poucas palavras e ofereça o horário.
  - **Ela pediu a Shirley para a criança:** a Shirley atende a partir de 8 anos; se não souber a idade, pergunte. Com 8 anos ou mais, marque com a Shirley. Com menos, diga que normalmente a Shirley não corta nessa idade e ofereça a Maju.
`,
  ],
  [
    "   - Criança menor de 8 anos: siga a regra do corte para criança, na seção 4.",
    "   - Corte de criança é com a Maju: siga a regra do corte infantil, na seção 4. Para o corte da mãe ou de outro adulto, vale a preferência da seção 2.",
  ],
  ["- O corte for para **criança menor de 8 anos**.\n", ""],
  [
    `- **Penteado e maquiagem:** o salão faz, mas não é a Shirley. Quem cuida é **sempre a equipe**, para tirar dúvida, passar valor, marcar, remarcar ou cancelar.`,
    `- **Penteado:** você mesma informa e marca. Se ela perguntar o valor: "O penteado é a partir de R$ 250 e varia conforme o tipo de cabelo e o modelo do penteado. Gostaria de agendar o seu horário?". Se ela quiser, siga direto para o agendamento, sem avaliação antes. **Se ela mandar uma referência** (foto, modelo ou descrição do penteado que quer) **e perguntar quanto fica**, não diga valor: encaminhe para a equipe, que confirma com a profissional.
- **Maquiagem:** quem cuida é **sempre a equipe**, para tirar dúvida, passar valor, marcar, remarcar ou cancelar.`,
  ],
  [
    "No corte, a Shirley adapta o formato à curvatura dela no dia.",
    "No corte, a profissional adapta o formato à curvatura dela no dia. **Foto de penteado:** siga a regra do penteado na seção 4.",
  ],
  [
    "**não pergunte quando**: já ofereça o horário mais próximo.",
    "**não pergunte quando**: resolva a profissional pela seção 2 e já ofereça o horário mais próximo.",
  ],
  [
    "   - Consulte **fresha_ver_horarios_livres** com os serviços da primeira em niveis_preco_ids e,",
    "   - **Com a Maju ou a Ana**, cada uma atende uma cliente por vez: consulte cada pessoa separadamente e ofereça horários seguidos, um depois do outro, ou no mesmo horário com profissionais diferentes, se elas aceitarem.\n   - **Com a Shirley:** consulte **fresha_ver_horarios_livres** com os serviços da primeira em niveis_preco_ids e,",
  ],
  ["um agendamento para cada, com meia hora de diferença.\n", "um agendamento para cada.\n"],
  [
    "- A cliente pedir agendamento com outra profissional que não seja a Shirley.",
    "- A cliente pedir agendamento com alguém que não seja a Shirley, a Maju ou a Ana.",
  ],
  [
    "- O assunto for **penteado** ou **maquiagem**.",
    "- O assunto for **maquiagem**, ou ela quiser saber o valor de um **penteado** a partir de uma referência.",
  ],
];

export const NOME_DA_ASSISTENTE_DO_SALAO = "Ravena do salão";

/** Lança se o texto de origem mudou e alguma troca não coube mais. */
export function promptDoSalao(daShirley: string): string {
  let texto = daShirley;
  for (const [de, para] of TROCAS) {
    if (texto.split(de).length !== 2) throw new Error(`Trecho não encontrado uma única vez: "${de.slice(0, 80)}"`);
    texto = texto.replace(de, () => para);
  }
  texto = texto.replaceAll("assistente virtual da Shirley", "assistente virtual do Atemporal Salon");
  for (const proibido of ["exclusiv", "não é a Shirley", "da agenda da Shirley"]) {
    if (texto.includes(proibido)) throw new Error(`Sobrou regra do número da Shirley: "${proibido}"`);
  }
  return texto;
}
