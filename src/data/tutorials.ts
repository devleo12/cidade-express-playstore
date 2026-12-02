export type TutorialRole = 'cliente' | 'entregador' | 'loja';
export type Tutorial = {
  id: string; role: TutorialRole; title: string; description: string; steps: string[];
  href: string; video?: string; captions?: string; poster?: string;
  captureScope?: 'public' | 'authenticated';
  topic: string; kind: 'illustration' | 'capture' | 'written'; publicIntro?: boolean; blockedReason?: string;
};
export const tutorials: Tutorial[] = [
  {
    "id": "primeiros-passos",
    "role": "cliente",
    "title": "Começando no Cidade Express",
    "description": "Conheça a busca, as lojas, o carrinho e seus pedidos.",
    "steps": [
      "Entre na sua conta como cliente.",
      "Na página inicial, explore os estabelecimentos disponíveis na cidade.",
      "Use Buscar para encontrar lojas ou produtos e abra a loja desejada."
    ],
    "href": "/",
    "video": "/tutorials/cliente-primeiros-passos.mp4",
    "kind": "illustration",
    "publicIntro": true,
    "topic": "Operação",
    "captions": "/tutorials/cliente-primeiros-passos.vtt",
    "poster": "/tutorials/cliente-primeiros-passos.webp"
  },
  {
    "id": "buscar-lojas",
    "role": "cliente",
    "title": "Encontrar lojas e produtos",
    "description": "Encontre opções e consulte os produtos antes da compra.",
    "steps": [
      "Abra Buscar no menu.",
      "Digite o que deseja encontrar e consulte os resultados.",
      "Toque em um estabelecimento para conferir seu catálogo."
    ],
    "href": "/search",
    "video": "/tutorials/cliente-buscar-lojas.mp4",
    "kind": "illustration",
    "publicIntro": false,
    "topic": "Operação",
    "captions": "/tutorials/cliente-buscar-lojas.vtt",
    "poster": "/tutorials/cliente-buscar-lojas.webp"
  },
  {
    "id": "comprar",
    "role": "cliente",
    "title": "Montar o carrinho",
    "description": "Escolha os itens e confira seu pedido.",
    "steps": [
      "Entre na loja e escolha os produtos disponíveis.",
      "Adicione os itens ao carrinho e ajuste quantidades.",
      "Confira os itens, endereço e valores antes de continuar."
    ],
    "href": "/cart",
    "video": "/tutorials/cliente-comprar.mp4",
    "kind": "illustration",
    "publicIntro": false,
    "topic": "Operação",
    "captions": "/tutorials/cliente-comprar.vtt",
    "poster": "/tutorials/cliente-comprar.webp"
  },
  {
    "id": "pagar",
    "role": "cliente",
    "title": "Pagamento do pedido",
    "description": "Conheça a etapa de pagamento e confirmação.",
    "steps": [
      "Após confirmar o pedido, acesse a etapa de pagamento apresentada.",
      "Confira valor e forma de pagamento disponíveis para o pedido.",
      "Conclua o pagamento e acompanhe o status; não pague fora da plataforma."
    ],
    "href": "/orders",
    "video": "/tutorials/cliente-pagar.mp4",
    "kind": "illustration",
    "publicIntro": false,
    "topic": "Financeiro",
    "captions": "/tutorials/cliente-pagar.vtt",
    "poster": "/tutorials/cliente-pagar.webp"
  },
  {
    "id": "acompanhar",
    "role": "cliente",
    "title": "Acompanhar pedidos",
    "description": "Consulte o andamento da compra e da entrega.",
    "steps": [
      "Abra Pedidos no menu.",
      "Selecione o pedido que deseja acompanhar.",
      "Confira os status atualizados e os detalhes da entrega."
    ],
    "href": "/orders",
    "video": "/tutorials/cliente-acompanhar.mp4",
    "kind": "illustration",
    "publicIntro": false,
    "topic": "Operação",
    "captions": "/tutorials/cliente-acompanhar.vtt",
    "poster": "/tutorials/cliente-acompanhar.webp"
  },
  {
    "id": "perfil",
    "role": "cliente",
    "title": "Perfil e endereços",
    "description": "Cuide das informações da sua conta.",
    "steps": [
      "Abra Perfil.",
      "Confira seus dados e as opções de endereço disponíveis.",
      "Revise as informações antes de salvar alterações."
    ],
    "href": "/profile",
    "video": "/tutorials/cliente-perfil.mp4",
    "kind": "illustration",
    "publicIntro": false,
    "topic": "Conta",
    "captions": "/tutorials/cliente-perfil.vtt",
    "poster": "/tutorials/cliente-perfil.webp"
  },
  {
    "id": "avaliar",
    "role": "cliente",
    "title": "Avaliar uma experiência",
    "description": "Entenda onde acompanhar e avaliar pedidos concluídos.",
    "steps": [
      "Entre em Pedidos e localize uma compra finalizada.",
      "Abra os detalhes e verifique se a opção de avaliação está disponível.",
      "Registre sua avaliação de forma respeitosa e objetiva."
    ],
    "href": "/orders",
    "video": "/tutorials/cliente-avaliar.mp4",
    "kind": "illustration",
    "publicIntro": false,
    "topic": "Operação",
    "captions": "/tutorials/cliente-avaliar.vtt",
    "poster": "/tutorials/cliente-avaliar.webp"
  },
  {
    "id": "suporte",
    "role": "cliente",
    "title": "Pedir ajuda",
    "description": "Abra um chamado para a equipe de suporte.",
    "steps": [
      "Entre em Suporte pelo menu.",
      "Escolha a opção de novo atendimento.",
      "Descreva o problema sem compartilhar senhas ou códigos de pagamento."
    ],
    "href": "/support",
    "video": "/tutorials/cliente-suporte.mp4",
    "kind": "illustration",
    "publicIntro": false,
    "topic": "Conta",
    "captions": "/tutorials/cliente-suporte.vtt",
    "poster": "/tutorials/cliente-suporte.webp"
  },
  {
    "id": "painel",
    "role": "entregador",
    "title": "Conhecer o painel",
    "description": "Entenda a visão geral do entregador.",
    "steps": [
      "Acesse sua conta de entregador.",
      "No Painel, consulte as informações da sua operação.",
      "Use Entregas para acompanhar solicitações e entregas."
    ],
    "href": "/driver",
    "video": "/tutorials/entregador-painel.mp4",
    "kind": "illustration",
    "publicIntro": true,
    "topic": "Operação",
    "captions": "/tutorials/entregador-painel.vtt",
    "poster": "/tutorials/entregador-painel.webp"
  },
  {
    "id": "cadastro",
    "role": "entregador",
    "title": "Cadastro e documentos",
    "description": "Veja como iniciar seu cadastro e acompanhar a documentação.",
    "steps": [
      "Complete as informações solicitadas no cadastro.",
      "Envie os documentos pelas telas oficiais da plataforma.",
      "Acompanhe o status de análise e mantenha seus dados atualizados."
    ],
    "href": "/driver/documents",
    "video": "/tutorials/entregador-cadastro.mp4",
    "kind": "illustration",
    "publicIntro": false,
    "topic": "Conta",
    "captions": "/tutorials/entregador-cadastro.vtt",
    "poster": "/tutorials/entregador-cadastro.webp"
  },
  {
    "id": "entregas",
    "role": "entregador",
    "title": "Visualizar entregas",
    "description": "Conheça a área de entregas.",
    "steps": [
      "Entre em Entregas pelo menu.",
      "Confira os detalhes das entregas apresentadas para seu perfil.",
      "Observe as informações de retirada e destino antes de agir."
    ],
    "href": "/driver/deliveries",
    "video": "/tutorials/entregador-entregas.mp4",
    "kind": "illustration",
    "publicIntro": false,
    "topic": "Operação",
    "captions": "/tutorials/entregador-entregas.vtt",
    "poster": "/tutorials/entregador-entregas.webp"
  },
  {
    "id": "fluxo",
    "role": "entregador",
    "title": "Executar uma entrega",
    "description": "Acompanhe o progresso de uma entrega atribuída.",
    "steps": [
      "Abra o registro da entrega atribuída.",
      "Siga as etapas disponíveis de retirada e deslocamento.",
      "Confirme as atualizações de status apenas quando cada etapa acontecer."
    ],
    "href": "/driver/deliveries",
    "video": "/tutorials/entregador-fluxo.mp4",
    "kind": "illustration",
    "publicIntro": false,
    "topic": "Operação",
    "captions": "/tutorials/entregador-fluxo.vtt",
    "poster": "/tutorials/entregador-fluxo.webp"
  },
  {
    "id": "localizacao",
    "role": "entregador",
    "title": "Localização durante entregas",
    "description": "Entenda o uso da localização.",
    "steps": [
      "Verifique as permissões de localização do aparelho.",
      "Mantenha a localização habilitada durante uma entrega ativa, quando solicitada.",
      "Confira a orientação da plataforma e respeite as regras de segurança no trânsito."
    ],
    "href": "/driver",
    "video": "/tutorials/entregador-localizacao.mp4",
    "kind": "illustration",
    "publicIntro": false,
    "topic": "Operação",
    "captions": "/tutorials/entregador-localizacao.vtt",
    "poster": "/tutorials/entregador-localizacao.webp"
  },
  {
    "id": "ganhos",
    "role": "entregador",
    "title": "Consultar ganhos",
    "description": "Veja informações financeiras das entregas.",
    "steps": [
      "Acesse Ganhos no menu do entregador.",
      "Consulte os valores e o histórico exibidos na sua conta.",
      "Confira sua carteira antes de solicitar uma retirada."
    ],
    "href": "/driver/earnings",
    "video": "/tutorials/entregador-ganhos.mp4",
    "kind": "illustration",
    "publicIntro": false,
    "topic": "Financeiro",
    "captions": "/tutorials/entregador-ganhos.vtt",
    "poster": "/tutorials/entregador-ganhos.webp"
  },
  {
    "id": "saques",
    "role": "entregador",
    "title": "Carteira e saques",
    "description": "Consulte saldos e solicitações de saque.",
    "steps": [
      "Abra Carteira.",
      "Consulte o saldo disponível e as informações exibidas.",
      "Revise sua chave e seus dados de saque antes de confirmar qualquer solicitação."
    ],
    "href": "/wallet",
    "video": "/tutorials/entregador-saques.mp4",
    "kind": "illustration",
    "publicIntro": false,
    "topic": "Financeiro",
    "captions": "/tutorials/entregador-saques.vtt",
    "poster": "/tutorials/entregador-saques.webp"
  },
  {
    "id": "suporte",
    "role": "entregador",
    "title": "Suporte do entregador",
    "description": "Saiba pedir ajuda com uma entrega ou a conta.",
    "steps": [
      "Abra Suporte.",
      "Inicie uma solicitação e detalhe o ocorrido.",
      "Acompanhe as respostas pela própria plataforma."
    ],
    "href": "/support",
    "video": "/tutorials/entregador-suporte.mp4",
    "kind": "illustration",
    "publicIntro": false,
    "topic": "Conta",
    "captions": "/tutorials/entregador-suporte.vtt",
    "poster": "/tutorials/entregador-suporte.webp"
  },
  {
    "id": "dashboard",
    "role": "loja",
    "title": "Painel do estabelecimento",
    "description": "Conheça os indicadores e os atalhos de gestão.",
    "steps": [
      "Acesse a conta do estabelecimento.",
      "No Dashboard, consulte o resumo da operação.",
      "Use o menu lateral para abrir pedidos, produtos e configurações."
    ],
    "href": "/business",
    "video": "/tutorials/loja-dashboard.mp4",
    "kind": "illustration",
    "publicIntro": true,
    "topic": "Operação",
    "captions": "/tutorials/loja-dashboard.vtt",
    "poster": "/tutorials/loja-dashboard.webp"
  },
  {
    "id": "pedidos",
    "role": "loja",
    "title": "Gerenciar pedidos",
    "description": "Acompanhe e atualize pedidos recebidos.",
    "steps": [
      "Abra Pedidos no menu do estabelecimento.",
      "Consulte os detalhes de cada compra.",
      "Use apenas as ações de status disponíveis e confirme antes de executar."
    ],
    "href": "/business/orders",
    "video": "/tutorials/loja-pedidos.mp4",
    "kind": "illustration",
    "publicIntro": false,
    "topic": "Operação",
    "captions": "/tutorials/loja-pedidos.vtt",
    "poster": "/tutorials/loja-pedidos.webp"
  },
  {
    "id": "produtos",
    "role": "loja",
    "title": "Cadastrar e editar produtos",
    "description": "Organize os itens do seu catálogo.",
    "steps": [
      "Acesse Produtos.",
      "Crie ou abra o item que deseja modificar.",
      "Revise nome, preço, descrição e disponibilidade antes de salvar."
    ],
    "href": "/business/products",
    "video": "/tutorials/loja-produtos.mp4",
    "kind": "illustration",
    "publicIntro": false,
    "topic": "Operação",
    "captions": "/tutorials/loja-produtos.vtt",
    "poster": "/tutorials/loja-produtos.webp"
  },
  {
    "id": "horarios",
    "role": "loja",
    "title": "Configurar horários",
    "description": "Informe quando seu estabelecimento funciona.",
    "steps": [
      "Acesse a área de horários do estabelecimento.",
      "Defina os dias e períodos de funcionamento.",
      "Salve e confira a informação apresentada aos clientes."
    ],
    "href": "/business/hours",
    "video": "/tutorials/loja-horarios.mp4",
    "kind": "illustration",
    "publicIntro": false,
    "topic": "Operação",
    "captions": "/tutorials/loja-horarios.vtt",
    "poster": "/tutorials/loja-horarios.webp"
  },
  {
    "id": "envios",
    "role": "loja",
    "title": "Solicitar uma entrega",
    "description": "Use a área Envios para pedidos de entrega.",
    "steps": [
      "Abra Envios no menu.",
      "Preencha destinatário e endereço de entrega.",
      "Confira a cotação exibida e confirme somente depois de revisar os dados."
    ],
    "href": "/business/shipping",
    "video": "/tutorials/loja-envios.mp4",
    "kind": "illustration",
    "publicIntro": false,
    "topic": "Operação",
    "captions": "/tutorials/loja-envios.vtt",
    "poster": "/tutorials/loja-envios.webp"
  },
  {
    "id": "operacao",
    "role": "loja",
    "title": "Painel operacional",
    "description": "Conheça o acompanhamento operacional.",
    "steps": [
      "Abra o Painel operacional a partir da área do estabelecimento.",
      "Consulte os pedidos e estados exibidos.",
      "Atualize as etapas da operação conforme a ação disponível."
    ],
    "href": "/business/operational",
    "video": "/tutorials/loja-operacao.mp4",
    "kind": "illustration",
    "publicIntro": false,
    "topic": "Operação",
    "captions": "/tutorials/loja-operacao.vtt",
    "poster": "/tutorials/loja-operacao.webp"
  },
  {
    "id": "configuracoes",
    "role": "loja",
    "title": "Configurações da loja",
    "description": "Revise os dados e preferências do estabelecimento.",
    "steps": [
      "Acesse Config. no menu.",
      "Revise os dados e opções da sua loja.",
      "Salve alterações e confira se estão refletidas corretamente."
    ],
    "href": "/business/settings",
    "video": "/tutorials/loja-configuracoes.mp4",
    "kind": "illustration",
    "publicIntro": false,
    "topic": "Conta",
    "captions": "/tutorials/loja-configuracoes.vtt",
    "poster": "/tutorials/loja-configuracoes.webp"
  },
  {
    "id": "carteira",
    "role": "loja",
    "title": "Financeiro e carteira",
    "description": "Saiba onde consultar valores e movimentações.",
    "steps": [
      "Abra Carteira no menu da loja.",
      "Confira saldos e movimentações apresentados.",
      "Antes de sacar, revise valores, taxas e dados de recebimento."
    ],
    "href": "/wallet",
    "video": "/tutorials/loja-carteira.mp4",
    "kind": "illustration",
    "publicIntro": false,
    "topic": "Financeiro",
    "captions": "/tutorials/loja-carteira.vtt",
    "poster": "/tutorials/loja-carteira.webp"
  },
  {
    "id": "suporte",
    "role": "loja",
    "title": "Suporte para estabelecimentos",
    "description": "Resolva dúvidas da operação.",
    "steps": [
      "Acesse Suporte no menu.",
      "Abra um chamado com detalhes do problema.",
      "Acompanhe o atendimento na central."
    ],
    "href": "/support",
    "video": "/tutorials/loja-suporte.mp4",
    "kind": "illustration",
    "publicIntro": false,
    "topic": "Conta",
    "captions": "/tutorials/loja-suporte.vtt",
    "poster": "/tutorials/loja-suporte.webp"
  },
  {
    "id": "senha",
    "role": "cliente",
    "title": "Alterar senha com segurança",
    "description": "Confirme sua senha atual, escolha uma senha forte e proteja suas sessões.",
    "steps": [
      "Abra Configurações da loja ou Perfil e localize Segurança da conta.",
      "Informe a senha atual, a nova senha e sua confirmação. Não use uma senha já utilizada.",
      "Conclua a verificação de segurança e toque em Alterar senha. A senha atual será validada pelo serviço de autenticação.",
      "Leia a confirmação. Outras sessões são encerradas quando possível; acessos já emitidos expiram no prazo da sessão."
    ],
    "href": "/profile",
    "topic": "Conta",
    "kind": "written"
  },
  {
    "id": "senha",
    "role": "loja",
    "title": "Alterar senha com segurança",
    "description": "Confirme sua senha atual, escolha uma senha forte e proteja suas sessões.",
    "steps": [
      "Abra Configurações da loja ou Perfil e localize Segurança da conta.",
      "Informe a senha atual, a nova senha e sua confirmação. Não use uma senha já utilizada.",
      "Conclua a verificação de segurança e toque em Alterar senha. A senha atual será validada pelo serviço de autenticação.",
      "Leia a confirmação. Outras sessões são encerradas quando possível; acessos já emitidos expiram no prazo da sessão."
    ],
    "href": "/business/settings",
    "topic": "Conta",
    "kind": "written"
  },
  {
    "id": "senha",
    "role": "entregador",
    "title": "Alterar senha com segurança",
    "description": "Confirme sua senha atual, escolha uma senha forte e proteja suas sessões.",
    "steps": [
      "Abra Configurações da loja ou Perfil e localize Segurança da conta.",
      "Informe a senha atual, a nova senha e sua confirmação. Não use uma senha já utilizada.",
      "Conclua a verificação de segurança e toque em Alterar senha. A senha atual será validada pelo serviço de autenticação.",
      "Leia a confirmação. Outras sessões são encerradas quando possível; acessos já emitidos expiram no prazo da sessão."
    ],
    "href": "/profile",
    "topic": "Conta",
    "kind": "written"
  },
  {
    "id": "fora-horario",
    "role": "cliente",
    "title": "Pedidos fora do horário: disponibilidade",
    "description": "Conheça o limite atual deste recurso antes de tentar utilizá-lo.",
    "steps": [
      "A configuração de pedidos fora do horário existe na área da loja.",
      "O fluxo completo do catálogo e do carrinho ainda bloqueia produtos físicos de lojas fechadas nesta versão.",
      "Não prometa recebimento antecipado até validar em homologação o aviso do próximo funcionamento, o aceite do cliente e a criação do pedido no servidor."
    ],
    "href": "/cart",
    "topic": "Operação",
    "kind": "written",
    "blockedReason": "Integração do carrinho com o fluxo de pedidos antecipados pendente. Não disponível para demonstração."
  },
  {
    "id": "fora-horario",
    "role": "loja",
    "title": "Pedidos fora do horário: disponibilidade",
    "description": "Conheça o limite atual deste recurso antes de tentar utilizá-lo.",
    "steps": [
      "A configuração de pedidos fora do horário existe na área da loja.",
      "O fluxo completo do catálogo e do carrinho ainda bloqueia produtos físicos de lojas fechadas nesta versão.",
      "Não prometa recebimento antecipado até validar em homologação o aviso do próximo funcionamento, o aceite do cliente e a criação do pedido no servidor."
    ],
    "href": "/business/settings",
    "topic": "Operação",
    "kind": "written",
    "blockedReason": "Integração do carrinho com o fluxo de pedidos antecipados pendente. Não disponível para demonstração."
  },
  {
    "id": "publico-explorar",
    "role": "cliente",
    "title": "Conheça a página inicial",
    "description": "Descubra a cidade, os produtos públicos e o aplicativo.",
    "steps": [
      "Acesse https://www.cidadeexpress.com.br/ e escolha sua cidade.",
      "Consulte as lojas e os produtos públicos. Para comprar, entre na sua conta.",
      "Consulte os demais materiais da Central de Ajuda."
    ],
    "href": "/",
    "video": "/tutorials/publico-explorar.mp4",
    "poster": "/tutorials/publico-explorar.webp",
    "captions": "/tutorials/publico-explorar.vtt",
    "kind": "capture",
    "publicIntro": true,
    "topic": "Primeiros passos"
  },
  {
    "id": "publico-acesso",
    "role": "cliente",
    "title": "Onde acessar sua conta",
    "description": "Localize o login, a verificação de segurança e a recuperação de senha.",
    "steps": [
      "Utilize Entrar no topo da página inicial.",
      "O formulário oferece e-mail, senha e verificação de segurança. Nunca compartilhe suas credenciais.",
      "Esta montagem termina antes do login. Recuperar senha fica na própria tela de acesso."
    ],
    "href": "/login",
    "video": "/tutorials/publico-acesso.mp4",
    "poster": "/tutorials/publico-acesso.webp",
    "captions": "/tutorials/publico-acesso.vtt",
    "kind": "capture",
    "publicIntro": true,
    "topic": "Primeiros passos"
  },
  {
    "id": "cliente-visao-geral-real",
    "role": "cliente",
    "title": "Cliente: onde encontrar cada função",
    "description": "Apresentação com capturas reais: saiba onde acessar cada função, sem operações financeiras.",
    "steps": [
      "No Início, você encontra as categorias e as lojas da sua cidade.",
      "Use Buscar no menu lateral e digite o nome de um produto ou loja.",
      "No catálogo, consulte categorias, descrição e preço. O botão mais aparece no produto.",
      "O menu Carrinho reúne os itens escolhidos. Nesta captura, ele está vazio. Não avançamos para pagamento.",
      "Em Pedidos, localize as abas de acompanhamento: novos, preparo, entrega, entregues e cancelados.",
      "No menu Perfil, a aba Dados Pessoais reúne as informações do seu cadastro. Os dados foram excluídos do enquadramento.",
      "A edição do endereço fica na aba Endereço, dentro do Perfil. Não exibimos os dados cadastrados.",
      "A opção de alteração de senha fica na aba Segurança do Perfil. Não alteramos nenhuma senha.",
      "Use Suporte para localizar Novo Ticket. Continue aprendendo pelos outros materiais da Central de Ajuda."
    ],
    "href": "/",
    "video": "/tutorials/cliente-visao-geral-real.mp4",
    "captions": "/tutorials/cliente-visao-geral-real.vtt",
    "poster": "/tutorials/cliente-visao-geral-real.webp",
    "topic": "Navegação real",
    "kind": "capture",
    "captureScope": "authenticated",
    "publicIntro": false
  },
  {
    "id": "loja-visao-geral-real",
    "role": "loja",
    "title": "Loja: onde encontrar cada função",
    "description": "Apresentação com capturas reais: saiba onde acessar cada função, sem operações financeiras.",
    "steps": [
      "O Dashboard reúne os indicadores e atalhos para pedidos, produtos e configurações. Valores foram ocultados.",
      "Em Pedidos, as abas organizam novos pedidos, preparo, prontos e entrega.",
      "A aba Histórico fica na própria tela de Pedidos. Esta conta estava sem pedidos históricos.",
      "Envios é o formulário para solicitar entregador em vendas fora do marketplace. Apresentamos a tela vazia, sem enviar solicitações.",
      "Use Produtos para consultar os itens cadastrados. Novo item abre o formulário de cadastro.",
      "O formulário oferece nome, descrição, tipo, preço, estoque, categoria, variações, complementos e imagem. Não salvamos itens.",
      "O menu Config. abre os dados do estabelecimento, endereço, entrega, horários e imagens. Dados de cadastro ficaram fora do recorte.",
      "Em Config., o bloco Localização exata da loja explica como confirmar o ponto de origem das rotas. Não alteramos a localização.",
      "Em Config., encontre abertura, fechamento e dias da semana. O controle fora do horário existe; o fluxo completo de compra continua pendente de integração.",
      "Suporte reúne os atendimentos da loja. Novo Ticket abre o formulário. Consulte os demais materiais da Central de Ajuda."
    ],
    "href": "/business",
    "video": "/tutorials/loja-visao-geral-real.mp4",
    "captions": "/tutorials/loja-visao-geral-real.vtt",
    "poster": "/tutorials/loja-visao-geral-real.webp",
    "topic": "Navegação real",
    "kind": "capture",
    "captureScope": "authenticated",
    "publicIntro": false
  },
  {
    "id": "entregador-visao-geral-real",
    "role": "entregador",
    "title": "Entregador: onde encontrar cada função",
    "description": "Apresentação com capturas reais: saiba onde acessar cada função, sem operações financeiras.",
    "steps": [
      "O Painel apresenta a disponibilidade e as entregas ativas. O botão Ficar online fica no topo; não alteramos a disponibilidade.",
      "O menu contém Painel, Entregas, Ganhos, Carteira, Perfil e Suporte. Ganhos e Carteira são apenas indicados, sem abrir telas financeiras.",
      "Em Entregas, encontre Ativas, Disponíveis e Concluídas. Nesta conta, não havia entrega em andamento.",
      "A aba Concluídas mostra o histórico. A conta utilizada ainda não tinha entregas concluídas.",
      "O Perfil reúne Dados Pessoais, Endereço e Segurança. O enquadramento exclui os dados do entregador.",
      "A opção de alteração de senha fica em Perfil, aba Segurança. Nenhuma senha foi preenchida ou alterada.",
      "Use Suporte para localizar Novo Ticket. Consulte os outros materiais da Central de Ajuda quando precisar."
    ],
    "href": "/driver",
    "video": "/tutorials/entregador-visao-geral-real.mp4",
    "captions": "/tutorials/entregador-visao-geral-real.vtt",
    "poster": "/tutorials/entregador-visao-geral-real.webp",
    "topic": "Navegação real",
    "kind": "capture",
    "captureScope": "authenticated",
    "publicIntro": false
  },
  {
    "id": "cliente-busca-catalogo-real",
    "role": "cliente",
    "title": "Cliente: busca e catálogo",
    "description": "Apresentação com capturas reais: saiba onde acessar cada função, sem operações financeiras.",
    "steps": [
      "No Início, você encontra as categorias e as lojas da sua cidade.",
      "Use Buscar no menu lateral e digite o nome de um produto ou loja.",
      "Os resultados aparecem abaixo da pesquisa. Selecione o item para abrir a loja.",
      "No catálogo, consulte categorias, descrição e preço. O botão mais aparece no produto."
    ],
    "href": "/search",
    "video": "/tutorials/cliente-busca-catalogo-real.mp4",
    "captions": "/tutorials/cliente-busca-catalogo-real.vtt",
    "poster": "/tutorials/cliente-busca-catalogo-real.webp",
    "topic": "Navegação real",
    "kind": "capture",
    "captureScope": "authenticated",
    "publicIntro": false
  },
  {
    "id": "cliente-perfil-ajuda-real",
    "role": "cliente",
    "title": "Cliente: perfil, endereço e ajuda",
    "description": "Apresentação com capturas reais: saiba onde acessar cada função, sem operações financeiras.",
    "steps": [
      "No menu Perfil, a aba Dados Pessoais reúne as informações do seu cadastro. Os dados foram excluídos do enquadramento.",
      "A edição do endereço fica na aba Endereço, dentro do Perfil. Não exibimos os dados cadastrados.",
      "A opção de alteração de senha fica na aba Segurança do Perfil. Não alteramos nenhuma senha.",
      "Use Suporte para localizar Novo Ticket. Continue aprendendo pelos outros materiais da Central de Ajuda."
    ],
    "href": "/profile",
    "video": "/tutorials/cliente-perfil-ajuda-real.mp4",
    "captions": "/tutorials/cliente-perfil-ajuda-real.vtt",
    "poster": "/tutorials/cliente-perfil-ajuda-real.webp",
    "topic": "Navegação real",
    "kind": "capture",
    "captureScope": "authenticated",
    "publicIntro": false
  },
  {
    "id": "loja-produtos-real",
    "role": "loja",
    "title": "Loja: onde cadastrar produtos",
    "description": "Apresentação com capturas reais: saiba onde acessar cada função, sem operações financeiras.",
    "steps": [
      "O Dashboard reúne os indicadores e atalhos para pedidos, produtos e configurações. Valores foram ocultados.",
      "Use Produtos para consultar os itens cadastrados. Novo item abre o formulário de cadastro.",
      "O formulário oferece nome, descrição, tipo, preço, estoque, categoria, variações, complementos e imagem. Não salvamos itens.",
      "Suporte reúne os atendimentos da loja. Novo Ticket abre o formulário. Consulte os demais materiais da Central de Ajuda."
    ],
    "href": "/business/products",
    "video": "/tutorials/loja-produtos-real.mp4",
    "captions": "/tutorials/loja-produtos-real.vtt",
    "poster": "/tutorials/loja-produtos-real.webp",
    "topic": "Navegação real",
    "kind": "capture",
    "captureScope": "authenticated",
    "publicIntro": false
  },
  {
    "id": "loja-configuracoes-real",
    "role": "loja",
    "title": "Loja: configurações e horários",
    "description": "Apresentação com capturas reais: saiba onde acessar cada função, sem operações financeiras.",
    "steps": [
      "O menu Config. abre os dados do estabelecimento, endereço, entrega, horários e imagens. Dados de cadastro ficaram fora do recorte.",
      "Em Config., o bloco Localização exata da loja explica como confirmar o ponto de origem das rotas. Não alteramos a localização.",
      "Em Config., encontre abertura, fechamento e dias da semana. O controle fora do horário existe; o fluxo completo de compra continua pendente de integração.",
      "Suporte reúne os atendimentos da loja. Novo Ticket abre o formulário. Consulte os demais materiais da Central de Ajuda."
    ],
    "href": "/business/settings",
    "video": "/tutorials/loja-configuracoes-real.mp4",
    "captions": "/tutorials/loja-configuracoes-real.vtt",
    "poster": "/tutorials/loja-configuracoes-real.webp",
    "topic": "Navegação real",
    "kind": "capture",
    "captureScope": "authenticated",
    "publicIntro": false
  },
  {
    "id": "loja-pedidos-envios-real",
    "role": "loja",
    "title": "Loja: pedidos, histórico e envios",
    "description": "Apresentação com capturas reais: saiba onde acessar cada função, sem operações financeiras.",
    "steps": [
      "Em Pedidos, as abas organizam novos pedidos, preparo, prontos e entrega.",
      "A aba Histórico fica na própria tela de Pedidos. Esta conta estava sem pedidos históricos.",
      "Envios é o formulário para solicitar entregador em vendas fora do marketplace. Apresentamos a tela vazia, sem enviar solicitações.",
      "Suporte reúne os atendimentos da loja. Novo Ticket abre o formulário. Consulte os demais materiais da Central de Ajuda."
    ],
    "href": "/business/orders",
    "video": "/tutorials/loja-pedidos-envios-real.mp4",
    "captions": "/tutorials/loja-pedidos-envios-real.vtt",
    "poster": "/tutorials/loja-pedidos-envios-real.webp",
    "topic": "Navegação real",
    "kind": "capture",
    "captureScope": "authenticated",
    "publicIntro": false
  },
  {
    "id": "entregador-entregas-real",
    "role": "entregador",
    "title": "Entregador: onde consultar entregas",
    "description": "Apresentação com capturas reais: saiba onde acessar cada função, sem operações financeiras.",
    "steps": [
      "O Painel apresenta a disponibilidade e as entregas ativas. O botão Ficar online fica no topo; não alteramos a disponibilidade.",
      "Em Entregas, encontre Ativas, Disponíveis e Concluídas. Nesta conta, não havia entrega em andamento.",
      "A aba Concluídas mostra o histórico. A conta utilizada ainda não tinha entregas concluídas.",
      "Use Suporte para localizar Novo Ticket. Consulte os outros materiais da Central de Ajuda quando precisar."
    ],
    "href": "/driver/deliveries",
    "video": "/tutorials/entregador-entregas-real.mp4",
    "captions": "/tutorials/entregador-entregas-real.vtt",
    "poster": "/tutorials/entregador-entregas-real.webp",
    "topic": "Navegação real",
    "kind": "capture",
    "captureScope": "authenticated",
    "publicIntro": false
  },
  {
    "id": "entregador-perfil-ajuda-real",
    "role": "entregador",
    "title": "Entregador: perfil e ajuda",
    "description": "Apresentação com capturas reais: saiba onde acessar cada função, sem operações financeiras.",
    "steps": [
      "O menu contém Painel, Entregas, Ganhos, Carteira, Perfil e Suporte. Ganhos e Carteira são apenas indicados, sem abrir telas financeiras.",
      "O Perfil reúne Dados Pessoais, Endereço e Segurança. O enquadramento exclui os dados do entregador.",
      "A opção de alteração de senha fica em Perfil, aba Segurança. Nenhuma senha foi preenchida ou alterada.",
      "Use Suporte para localizar Novo Ticket. Consulte os outros materiais da Central de Ajuda quando precisar."
    ],
    "href": "/profile",
    "video": "/tutorials/entregador-perfil-ajuda-real.mp4",
    "captions": "/tutorials/entregador-perfil-ajuda-real.vtt",
    "poster": "/tutorials/entregador-perfil-ajuda-real.webp",
    "topic": "Navegação real",
    "kind": "capture",
    "captureScope": "authenticated",
    "publicIntro": false
  }
];
