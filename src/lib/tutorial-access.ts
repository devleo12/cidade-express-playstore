import type { Tutorial } from '../data/tutorials';

export function canViewTutorial(tutorial: Tutorial, role: string | null) {
  if (tutorial.publicIntro) return true;
  if (role === 'admin') return true;
  return tutorial.role === ({ client: 'cliente', company: 'loja', courier: 'entregador' } as Record<string, string>)[role || ''];
}

export function normalizeTutorialSearch(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR').trim();
}
