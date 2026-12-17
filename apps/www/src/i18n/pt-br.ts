// The site's Brazilian Portuguese text, written for Brazil as the interface's pt-BR translation is, not
// translated word for word (docs/guidelines/brand.md, "Voice").
import type { SiteMessages } from "./en";

const ptBR: SiteMessages = {
  meta: {
    title: "Symbolon: Uma conta. Todos os apps.",
    description:
      "Um provedor de identidade OpenID Connect gratuito e auto-hospedado. Uma conta para todos os apps da sua organização, inclusive os de parceiros, em uma implantação pequena.",
  },
  shell: {
    skip: "Pular para o conteúdo",
    home: "Página inicial do Symbolon",
    nav: "Principal",
    product: "Produto",
    selfHost: "Hospedar",
    developers: "Desenvolvedores",
    docs: "Docs",
    github: "GitHub",
    language: "Idioma",
  },
  hero: {
    eyebrow: "Código aberto · Versão 0.1",
    title: "Uma conta. Todos os apps.",
    lead: "O Symbolon dá às pessoas da sua organização uma conta para todos os apps que vocês usam, deixa que apps de parceiros também as conectem, e roda como uma implantação pequena e gratuita.",
    primary: "Implantar o Symbolon",
    secondary: "Ver o código",
    note: "Apache-2.0. Sem plano pago, sem versão hospedada, sem telemetria.",
    shotAlt: "A página de usuários de uma instância chamada Acme, com sete pessoas e o último acesso de cada uma.",
    sheetAlt: "A página de entrada da Acme, com campos de e-mail e senha.",
  },
  pillars: {
    title: "Para que serve o Symbolon",
    items: [
      {
        title: "Uma conta",
        text: "As pessoas entram uma vez, com uma conta, em todos os apps da sua organização.",
        proof: "OpenID Connect padrão: qualquer app que ofereça “Entrar com…” via OpenID Connect se conecta.",
      },
      {
        title: "Parcerias mais fáceis",
        text: "O app de um parceiro conecta as suas pessoas com as contas que elas já têm, depois que elas concordam.",
        proof: "Cada app se registra com o próprio cliente, e as pessoas veem e aprovam o que ele recebe.",
      },
      {
        title: "Pequeno e gratuito",
        text: "Uma implantação, com todos os recursos e sem plano pago.",
        proof: "Um servidor Node.js ou um Cloudflare Worker. Apache-2.0, sem versão enterprise.",
      },
    ],
  },
  journey: {
    kicker: "Para quem entra",
    title: "Entre uma vez. Depois é só usar os apps.",
    lead: "As páginas que as pessoas veem levam o nome da sua organização, não o nosso, e dizem com clareza o que cada app recebe.",
    steps: [
      {
        title: "Entrar na Acme",
        text: "Um e-mail e uma senha para todos os apps da Acme, com verificação em duas etapas para quem ativar.",
        alt: "A página de entrada da Acme.",
      },
      {
        title: "Concordar uma vez",
        text: "O app de um parceiro pede permissão antes de ver qualquer coisa. Os apps da própria organização não perguntam.",
        alt: "A página de consentimento da Acme, perguntando se o Portal Northwind pode saber quem é o Daniel e ver o nome e o e-mail dele.",
      },
      {
        title: "Manter o controle",
        text: "Cada pessoa vê onde está conectada, sai de qualquer lugar e retira o acesso de um app.",
        alt: "A página da conta do Daniel, com os dados dele, a verificação em duas etapas e os dois dispositivos conectados.",
      },
    ],
  },
  dashboard: {
    kicker: "Para quem administra",
    title: "Tudo em um painel.",
    lead: "Adicione pessoas, dê funções a elas, registre apps e decida quem pode usar cada um. Toda mudança fica no registro de auditoria.",
    tabs: "Páginas do painel",
    pages: {
      users: {
        label: "Usuários",
        text: "Adicione pessoas você mesmo ou convide por e-mail. Desative uma conta e as sessões dela terminam, e os tokens que os apps têm deixam de valer.",
        alt: "A página de usuários, com sete pessoas da Acme.",
      },
      apps: {
        label: "Apps",
        text: "Registre apps com servidor, de página única e móveis. Marque seus próprios apps como próprios, ou deixe só algumas funções entrarem em um deles.",
        alt: "A página de apps, com cinco apps: um público, um próprio e um restrito.",
      },
      roles: {
        label: "Funções",
        text: "As funções dão permissões no painel e chegam aos apps que as pedem no token de ID.",
        alt: "A página de funções, com Proprietário, Engenharia, Financeiro e Suporte.",
      },
      audit: {
        label: "Auditoria",
        text: "Quem fez o quê, e quando: entradas, consentimentos e cada mudança feita por um administrador.",
        alt: "O registro de auditoria, com as entradas, os consentimentos e as mudanças de hoje.",
      },
    },
  },
  branding: {
    kicker: "Sua marca",
    title: "O seu nome em todas as páginas. Não o nosso.",
    lead: "Defina o nome, o logo e a cor de destaque da sua organização. As páginas de entrada, consentimento e conta mostram os três, sem nenhum “Powered by”.",
    points: [
      "O seu nome no título de cada página e na aba do navegador",
      "Um logo em PNG, JPEG ou WebP",
      "Uma cor de destaque para botões e links",
      "Tema claro e escuro, conforme o dispositivo de cada pessoa",
    ],
    signInAlt: "A página de entrada da Acme no laranja da Acme, com o logo dela.",
    settingsAlt: "As configurações de marca, onde a Acme definiu o nome, a cor de destaque e o logo.",
  },
  security: {
    kicker: "Segurança, em fatos",
    title: "Feito para guardar o acesso a todos os apps.",
    lead: "Um provedor de identidade protege tudo o que confia nele, então isto vem em toda instância, ativado de fábrica.",
    items: [
      {
        title: "Senhas com Argon2id",
        text: "As senhas são guardadas com hash Argon2id, e nunca registradas nem mostradas de novo.",
      },
      {
        title: "Segredos criptografados",
        text: "As chaves de assinatura e os segredos dos apps ficam criptografados com um segredo que só você tem.",
      },
      {
        title: "Verificação em duas etapas",
        text: "Apps autenticadores com códigos de recuperação, para quem ativar.",
      },
      {
        title: "Limites de tentativas",
        text: "Entradas, redefinições e pedidos de token têm limite por conta e por endereço.",
      },
      {
        title: "Registro de auditoria",
        text: "Entradas, consentimentos e mudanças no painel: quem, quando e de onde.",
      },
      {
        title: "Páginas rígidas",
        text: "Páginas renderizadas no servidor, sob uma política de segurança de conteúdo rígida. Funcionam sem JavaScript.",
      },
      {
        title: "Troca de chaves",
        text: "Troque as chaves de assinatura pelo painel. Os apps encontram a chave nova no conjunto publicado.",
      },
      {
        title: "Testado contra o padrão",
        text: "Os planos de conformidade Basic e Config da OpenID Foundation dão os resultados esperados. Sem certificação.",
      },
    ],
  },
  run: {
    kicker: "Hospedar",
    title: "Roda onde você já está.",
    lead: "Um contêiner, com SQLite em um volume ou com PostgreSQL. Ou um Cloudflare Worker com D1. Todos os recursos nos dois.",
    tabs: "Onde roda",
    docker: {
      label: "Docker",
      note: "Depois abra /setup e assuma a instância com o token de configuração que o contêiner mostra.",
    },
    workers: {
      label: "Cloudflare Workers",
      note: "Requer o plano pago do Workers. Abra /setup e encontre o token de configuração nos logs do Worker.",
      configComment: "Coloque o id do banco, o seu emissor e o domínio dele em apps/workers/wrangler.jsonc",
    },
    secretComment: "Um segredo que só você guarda, como o de: openssl rand -base64 32",
    guide: "Ler o guia de operação",
  },
  integrate: {
    kicker: "Desenvolvedores",
    title: "Qualquer biblioteca OpenID Connect se conecta.",
    lead: "Fluxo de código de autorização com PKCE, descoberta e tokens assinados com RS256. Aponte uma biblioteca para o emissor e ela encontra o resto.",
    endpoints: "Endpoints",
    guide: "Ler o guia de integração",
  },
  free: {
    title: "Gratuito, e vai continuar assim.",
    text: "Todos os recursos estão em uma única edição de código aberto, sob a licença Apache-2.0. Não há plano pago, versão hospedada nem telemetria.",
    points: ["Apache-2.0", "Sem plano pago", "Sem versão hospedada", "Sem telemetria"],
  },
  name: {
    title: "Por que “Symbolon”",
    text: "Na Grécia antiga, um symbolon era uma peça quebrada em duas. Cada parte ficava com uma metade, e anos depois as metades eram encaixadas para provar quem era quem. Não precisava de testemunha: nenhuma outra peça combinava com a quebra. Um provedor de identidade funciona do mesmo jeito. O encaixe é a prova.",
    more: "A história do nome",
  },
  closing: {
    title: "Dê às suas pessoas uma conta só.",
    text: "Implante em um servidor que você já tem, ou na Cloudflare, e conecte o primeiro app hoje.",
    primary: "Implantar o Symbolon",
    secondary: "Ver no GitHub",
  },
  footer: {
    tagline: "Uma conta. Todos os apps.",
    product: "Produto",
    docs: "Docs",
    project: "Projeto",
    roadmap: "Roadmap",
    operatorGuide: "Guia de operação",
    integrationGuide: "Guia de integração",
    conformance: "Conformidade",
    security: "Política de segurança",
    releases: "Versões",
    contributing: "Como contribuir",
    license: "Licença",
    legal: "Apache-2.0. Feito pela coden.agency.",
  },
  notFound: {
    title: "Esta página não está aqui.",
    text: "O endereço pode estar errado, ou a página mudou de lugar.",
    home: "Ir para a página inicial",
  },
};

export default ptBR;
