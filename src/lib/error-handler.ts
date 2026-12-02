import { toast } from 'sonner';
import { AxiosError } from 'axios';

export interface ApiErrorResponse {
  success: boolean;
  error: string;
  message: string;
  data?: any;
}

export interface AppError {
  code: string;
  message: string;
  statusCode: number;
  isOperational: boolean;
}

// Códigos de erro conhecidos
export const ERROR_CODES = {
  // Autenticação
  UNAUTHORIZED: 'UNAUTHORIZED',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  SESSION_EXPIRED: 'SESSION_EXPIRED',
  
  // Validação
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  INVALID_INPUT: 'INVALID_INPUT',
  
  // Recursos
  NOT_FOUND: 'NOT_FOUND',
  ALREADY_EXISTS: 'ALREADY_EXISTS',
  FORBIDDEN: 'FORBIDDEN',
  
  // Servidor
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
  
  // Rede
  NETWORK_ERROR: 'NETWORK_ERROR',
  TIMEOUT: 'TIMEOUT',
} as const;

// Mensagens amigáveis para o usuário
export const ERROR_MESSAGES: Record<string, string> = {
  // Autenticação
  UNAUTHORIZED: 'Você precisa fazer login para continuar.',
  INVALID_CREDENTIALS: 'Email ou senha incorretos. Tente novamente.',
  TOKEN_EXPIRED: 'Sua sessão expirou. Faça login novamente.',
  SESSION_EXPIRED: 'Sua sessão expirou. Faça login novamente.',
  
  // Validação
  VALIDATION_ERROR: 'Dados inválidos. Verifique os campos e tente novamente.',
  INVALID_INPUT: 'Preencha todos os campos corretamente.',
  
  // Recursos
  NOT_FOUND: 'Registro não encontrado.',
  ALREADY_EXISTS: 'Este registro já existe.',
  FORBIDDEN: 'Você não tem permissão para acessar este recurso.',
  
  // Servidor
  INTERNAL_ERROR: 'Algo deu errado. Tente novamente mais tarde.',
  SERVICE_UNAVAILABLE: 'Serviço temporariamente indisponível. Tente novamente mais tarde.',
  
  // Rede
  NETWORK_ERROR: 'Verifique sua conexão com a internet.',
  TIMEOUT: 'A operação demorou muito. Tente novamente.',
  
  // Fallback
  DEFAULT: 'Algo deu errado. Tente novamente.',
};

// Obter mensagem amigável
export function getFriendlyError(error: unknown): string {
  if (error instanceof AxiosError) {
    const response = error.response?.data as ApiErrorResponse;
    
    // Se o backend enviou uma resposta padronizada
    if (response?.message) {
      return response.message;
    }
    
    // Tratamento por código de status HTTP
    switch (error.response?.status) {
      case 400:
        return ERROR_MESSAGES.VALIDATION_ERROR;
      case 401:
        return ERROR_MESSAGES.UNAUTHORIZED;
      case 403:
        return ERROR_MESSAGES.FORBIDDEN;
      case 404:
        return ERROR_MESSAGES.NOT_FOUND;
      case 409:
        return ERROR_MESSAGES.ALREADY_EXISTS;
      case 422:
        return ERROR_MESSAGES.VALIDATION_ERROR;
      case 500:
        return ERROR_MESSAGES.INTERNAL_ERROR;
      case 503:
        return ERROR_MESSAGES.SERVICE_UNAVAILABLE;
      default:
        break;
    }
    
    // Erro de rede
    if (error.code === 'ECONNABORTED') {
      return ERROR_MESSAGES.TIMEOUT;
    }
    if (!error.response) {
      return ERROR_MESSAGES.NETWORK_ERROR;
    }
  }
  
  if (error instanceof Error) {
    // Verificar se é um erro conhecido
    for (const [code, message] of Object.entries(ERROR_MESSAGES)) {
      if (error.message.toLowerCase().includes(code.toLowerCase().replace(/_/g, ' '))) {
        return message;
      }
    }
    
    return error.message;
  }
  
  return ERROR_MESSAGES.DEFAULT;
}

// Exibir erro como toast
export function showError(error: unknown, title: string = 'Erro'): void {
  const message = getFriendlyError(error);
  toast.error(title, {
    description: message,
    duration: 5000,
  });
  
  // Log para debugging em desenvolvimento
  if (import.meta.env.DEV) {
    console.error('[Error Handler]', error);
  }
}

// Exibir sucesso como toast
export function showSuccess(message: string, description?: string): void {
  toast.success(message, {
    description,
    duration: 3000,
  });
}

// Exibir warning como toast
export function showWarning(message: string, description?: string): void {
  toast.warning(message, {
    description,
    duration: 4000,
  });
}

// Exibir info como toast
export function showInfo(message: string, description?: string): void {
  toast.info(message, {
    description,
    duration: 3000,
  });
}

// Criar erro operacional ( Known errors )
export function createError(message: string, statusCode: number = 500, code?: string): AppError {
  return {
    code: code || 'UNKNOWN',
    message,
    statusCode,
    isOperational: true,
  };
}

// Verificar se é erro operacional
export function isOperationalError(error: any): error is AppError {
  return error?.isOperational === true;
}