export const passwordRules = [
  { key: 'length', label: 'Pelo menos 8 caracteres', test: (value: string) => value.length >= 8 },
  { key: 'upper', label: 'Uma letra maiúscula', test: (value: string) => /[A-Z]/.test(value) },
  { key: 'lower', label: 'Uma letra minúscula', test: (value: string) => /[a-z]/.test(value) },
  { key: 'number', label: 'Um número', test: (value: string) => /\d/.test(value) },
  { key: 'symbol', label: 'Um símbolo', test: (value: string) => /[^A-Za-z0-9]/.test(value) },
] as const;

export const isStrongPassword = (value: string) => passwordRules.every(rule => rule.test(value));

export const passwordPolicyMessage = 'A senha deve ter ao menos 8 caracteres, com letra maiúscula, minúscula, número e símbolo.';
