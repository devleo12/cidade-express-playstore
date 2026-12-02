import { supabase } from '@/integrations/supabase/client';

export const CONVERSATION_ATTACHMENT_BUCKET = 'conversation-attachments';
export const CONVERSATION_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const CONVERSATION_ATTACHMENT_ACCEPT = 'image/jpeg,image/png,image/webp,image/gif,application/pdf,text/plain,text/csv,.doc,.docx,.xls,.xlsx';

const allowedMimeTypes = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'image/gif',
  'application/pdf', 'text/plain', 'text/csv',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);

const allowedExtensions = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'pdf', 'txt', 'csv', 'doc', 'docx', 'xls', 'xlsx']);

export interface ConversationAttachment {
  attachment_path: string;
  attachment_name: string;
  attachment_type: string;
  attachment_size: number;
}

function extension(name: string) {
  return name.split('.').pop()?.toLocaleLowerCase('pt-BR') || '';
}

function safeFileName(name: string) {
  const normalized = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  const safe = normalized.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return (safe || 'anexo').slice(-120);
}

export function validateConversationAttachment(file: File) {
  if (!file.size || file.size > CONVERSATION_ATTACHMENT_MAX_BYTES) {
    throw new Error('O anexo deve ter no máximo 10 MB.');
  }
  if (!allowedMimeTypes.has(file.type) && !allowedExtensions.has(extension(file.name))) {
    throw new Error('Formato não permitido. Envie imagem, PDF, TXT, CSV, Word ou Excel.');
  }
}

export async function uploadConversationAttachment(file: File): Promise<ConversationAttachment> {
  validateConversationAttachment(file);
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError) throw authError;
  if (!user) throw new Error('Entre na sua conta para enviar anexos.');

  const path = `${user.id}/${crypto.randomUUID()}/${safeFileName(file.name)}`;
  const { error } = await supabase.storage.from(CONVERSATION_ATTACHMENT_BUCKET).upload(path, file, {
    contentType: file.type || 'application/octet-stream',
    cacheControl: '3600',
    upsert: false,
  });
  if (error) throw error;
  return {
    attachment_path: path,
    attachment_name: file.name.slice(0, 255),
    attachment_type: file.type || 'application/octet-stream',
    attachment_size: file.size,
  };
}

export async function removeConversationAttachment(path: string) {
  await supabase.storage.from(CONVERSATION_ATTACHMENT_BUCKET).remove([path]);
}

export async function createConversationAttachmentUrl(path: string) {
  const { data, error } = await supabase.storage.from(CONVERSATION_ATTACHMENT_BUCKET).createSignedUrl(path, 300);
  if (error) throw error;
  return data.signedUrl;
}

