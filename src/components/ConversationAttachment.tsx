import { useEffect, useState } from 'react';
import { Download, FileText, ImageIcon, Loader2 } from 'lucide-react';
import { createConversationAttachmentUrl } from '@/services/conversationAttachmentService';

type Props = {
  path?: string | null;
  name?: string | null;
  type?: string | null;
  size?: number | null;
};

function readableSize(size?: number | null) {
  if (!size) return '';
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

export function ConversationAttachment({ path, name, type, size }: Props) {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setUrl('');
    setFailed(false);
    if (!path) return;
    createConversationAttachmentUrl(path)
      .then((signedUrl) => { if (active) setUrl(signedUrl); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [path]);

  if (!path) return null;
  const image = type?.startsWith('image/');
  const label = name || 'Anexo';

  if (image && url) {
    return (
      <a href={url} target="_blank" rel="noreferrer" className="mt-2 block overflow-hidden rounded-lg border bg-background/70">
        <img src={url} alt={label} loading="lazy" className="max-h-64 w-full object-contain" />
        <span className="flex items-center gap-2 px-2 py-1.5 text-xs text-foreground">
          <ImageIcon className="h-3.5 w-3.5" /> <span className="min-w-0 flex-1 truncate">{label}</span> {readableSize(size)}
        </span>
      </a>
    );
  }

  return (
    <a
      href={url || undefined}
      target="_blank"
      rel="noreferrer"
      aria-disabled={!url}
      className="mt-2 flex items-center gap-2 rounded-lg border bg-background/70 p-2 text-xs text-foreground"
      onClick={(event) => { if (!url) event.preventDefault(); }}
    >
      {failed ? <FileText className="h-4 w-4 text-destructive" /> : url ? <Download className="h-4 w-4" /> : <Loader2 className="h-4 w-4 animate-spin" />}
      <span className="min-w-0 flex-1"><strong className="block truncate">{label}</strong><span className="opacity-70">{failed ? 'Anexo indisponível' : readableSize(size)}</span></span>
    </a>
  );
}
