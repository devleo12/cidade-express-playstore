import { useState, useCallback } from 'react';
import { toast } from 'sonner';

interface CepResponse {
  cep: string;
  logradouro: string;
  complemento: string;
  bairro: string;
  localidade?: string;
  locality?: string;
  cidade?: string;
  uf: string;
  erro?: boolean;
}

interface UseCepSearchOptions {
  onCepFound?: (data: {
    address: string;
    neighborhood: string;
    city: string;
    state: string;
    complement: string;
  }) => void;
}

export function useCepSearch(options: UseCepSearchOptions = {}) {
  const [isLoading, setIsLoading] = useState(false);

  const searchCep = useCallback(async (cep: string) => {
    const cepNumbers = cep.replace(/\D/g, '');
    if (cepNumbers.length !== 8) return;

    setIsLoading(true);
    try {
      const response = await fetch(`https://viacep.com.br/ws/${cepNumbers}/json/`);
      const data: CepResponse = await response.json();

      if (data.erro) {
        toast.error('CEP não encontrado');
        return;
      }

      const addressData = {
              address: data.logradouro || '',
              neighborhood: data.bairro || '',
              city: data.localidade || data.locality || data.cidade || '',
              state: data.uf || '',
              complement: data.complemento || '',
            };

      options.onCepFound?.(addressData);
      toast.success('Endereço preenchido automaticamente');
    } catch (error) {
      console.error('Error searching CEP:', error);
      toast.error('Erro ao buscar CEP');
    } finally {
      setIsLoading(false);
    }
  }, [options.onCepFound]);

  const formatCep = useCallback((value: string): string => {
    const numbers = value.replace(/\D/g, '');
    return numbers.replace(/^(\d{5})(\d)/, '$1-$2').slice(0, 9);
  }, []);

  const handleCepChange = useCallback((value: string, setCep: (value: string) => void) => {
    const formatted = formatCep(value);
    setCep(formatted);

    if (formatted.replace(/\D/g, '').length === 8) {
      searchCep(formatted);
    }
  }, [formatCep, searchCep]);

  return {
    isLoading,
    searchCep,
    formatCep,
    handleCepChange,
  };
}
