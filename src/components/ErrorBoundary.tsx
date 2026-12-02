import { Component, ReactNode } from 'react';
import { showError } from '@/lib/error-handler';
import { recoverFromStaleFrontend } from '@/lib/frontend-recovery';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
  error?: Error;
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: any) {
    console.error('[ErrorBoundary] Erro capturado:', error, errorInfo);

    // Após um deploy, uma aba antiga pode tentar misturar o HTML novo com
    // chunks antigos. Uma única recarga controlada busca a versão coerente.
    if (recoverFromStaleFrontend(error)) return;
    
    // Mostrar erro amigável
    showError(error, 'Erro inesperado');
  }

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      return (
        <div className="flex min-h-[50vh] flex-col items-center justify-center p-4 text-center">
          <div className="mb-4 rounded-full bg-destructive/10 p-4">
            <svg
              className="h-8 w-8 text-destructive"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
              />
            </svg>
          </div>
          <h2 className="mb-2 text-xl font-bold text-foreground">
            Algo deu errado
          </h2>
          <p className="mb-4 text-sm text-muted-foreground">
            Tente atualizar a página ou entrar em contato com o suporte.
          </p>
          <button
            onClick={() => window.location.reload()}
            className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
          >
            Atualizar página
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}

// Hook para usar em componentes
export function useErrorHandler() {
  return {
    handleError: (error: any) => {
      console.error('[Error Handler]', error);
      showError(error);
    },
  };
}
