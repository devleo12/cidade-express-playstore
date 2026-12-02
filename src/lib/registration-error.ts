export type RegistrationKind = 'client' | 'company' | 'courier';

type AuthLikeError = {
  code?: string;
  message?: string;
  status?: number;
};

export function isDatabaseSignupError(error: unknown): boolean {
  const candidate = (error || {}) as AuthLikeError;
  const code = (candidate.code || '').toLowerCase();
  const message = (candidate.message || '').toLowerCase();
  return code === 'unexpected_failure'
    || code === 'database_error'
    || message.includes('database error saving new user')
    || message.includes('error saving new user');
}

export function registrationErrorMessage(
  error: unknown,
  kind: RegistrationKind = 'client',
): string {
  const candidate = (error || {}) as AuthLikeError;
  const code = (candidate.code || '').toLowerCase();
  const message = (candidate.message || '').toLowerCase();

  if (code === 'user_already_exists' || code === 'email_exists'
    || message.includes('already registered') || message.includes('already exists')) {
    return 'Este e-mail já possui uma conta. Entre com sua senha ou recupere o acesso.';
  }
  if (code === 'email_address_invalid' || message.includes('invalid email')) {
    return 'O e-mail informado não é válido. Confira a digitação.';
  }
  if (code === 'weak_password' || message.includes('weak password')) {
    return 'A senha não atende aos requisitos de segurança. Escolha uma senha mais forte.';
  }
  if (code === 'captcha_failed' || message.includes('captcha')) {
    return 'A verificação de segurança expirou ou não foi aceita. Faça a verificação novamente.';
  }
  if (code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit'
    || candidate.status === 429) {
    return 'Foram feitas muitas tentativas. Aguarde um minuto e tente novamente.';
  }
  if (code === 'signup_disabled' || message.includes('signups not allowed')) {
    return 'Novos cadastros estão temporariamente indisponíveis. Tente novamente mais tarde.';
  }
  if (message.includes('timeout') || message.includes('fetch') || message.includes('network')
    || message.includes('signal') || message.includes('abort')) {
    return 'A conexão demorou mais que o esperado. Confira sua internet e tente novamente.';
  }
  if (isDatabaseSignupError(candidate)) {
    if (kind === 'company') {
      return 'Não foi possível concluir o cadastro da loja. Confira se o CNPJ ou o e-mail já possuem cadastro.';
    }
    if (kind === 'courier') {
      return 'Não foi possível concluir o cadastro. Confira se o CPF, a CNH, a placa ou o e-mail já possuem cadastro.';
    }
    return 'Não foi possível concluir o cadastro. Confira se o CPF ou o e-mail já possuem uma conta.';
  }

  return 'Não foi possível criar a conta agora. Confira os dados informados e tente novamente.';
}

export function friendlyRegistrationError(
  error: unknown,
  kind: RegistrationKind = 'client',
): Error {
  return new Error(registrationErrorMessage(error, kind));
}
