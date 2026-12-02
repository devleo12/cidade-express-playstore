import { useState } from 'react';
import { Camera, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { SmartImageUpload } from '@/components/images/SmartImageUpload';
import type { ImageSelection } from '@/lib/image-system';
import { uploadManagedImage } from '@/services/managedImageService';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';

interface AvatarUploadProps {
  currentAvatarUrl?: string;
  onUpload: (url: string) => void;
  userName?: string;
}

export default function AvatarUpload({ currentAvatarUrl, onUpload }: AvatarUploadProps) {
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState<ImageSelection | null>(null);
  const [isUploading, setIsUploading] = useState(false);

  const save = async () => {
    if (!selection) return;
    setIsUploading(true);
    try {
      const result = await uploadManagedImage(selection, 'profile');
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        await Promise.all([
          supabase.from('profiles').update({ avatar_image_meta: result.metadata }).eq('id', user.id),
          supabase.from('users').update({ avatar_image_meta: result.metadata }).eq('id', user.id),
        ]);
      }
      onUpload(result.publicUrl);
      setSelection(null);
      setOpen(false);
      toast.success('Foto atualizada com sucesso!');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Erro ao fazer upload da foto');
    } finally { setIsUploading(false); }
  };

  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button type="button" size="icon" variant="secondary" className="h-8 w-8 rounded-full" aria-label="Alterar foto de perfil"><Camera className="h-4 w-4" /></Button></DialogTrigger>
    <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
      <DialogHeader><DialogTitle>Alterar foto de perfil</DialogTitle></DialogHeader>
      <SmartImageUpload surface="profile" value={selection} onChange={setSelection} currentUrl={currentAvatarUrl} disabled={isUploading} />
      <Button type="button" onClick={() => void save()} disabled={!selection || isUploading}>{isUploading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Salvar foto</Button>
    </DialogContent>
  </Dialog>;
}
