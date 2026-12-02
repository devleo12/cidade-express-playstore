import { useState } from 'react';
import { Clock, MapPin, Navigation, Phone, ShieldCheck, Truck } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { orderService } from '@/services';
import {
  type CourierDelivery, collectCourierOrder, fullDeliveryAddress, routeLinks,
} from '@/services/courierDeliveryService';

function money(value: number) {
  return Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function phoneHref(phone: string | null | undefined) {
  const digits = (phone || '').replace(/\D/g, '');
  return digits ? `tel:+${digits.startsWith('55') && digits.length > 11 ? digits : `55${digits}`}` : undefined;
}

export function CourierActiveDeliveryCard({ delivery, onChange }: {
  delivery: CourierDelivery;
  onChange: () => void;
}) {
  const codeLength = delivery.customer_code_is_birth_date ? 4 : 6;
  const [routeOpen, setRouteOpen] = useState(false);
  const [completeOpen, setCompleteOpen] = useState(false);
  const [deliveryCode, setDeliveryCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [collectionInput, setCollectionInput] = useState('');
  const [collectionBusy, setCollectionBusy] = useState(false);
  const [collectionMessage, setCollectionMessage] = useState('');
  const [scanning,setScanning]=useState(false);

  async function scan() {
    const Barcode = (window as any).BarcodeDetector;
    if(!Barcode) { toast.info('Leitura por câmera indisponível neste navegador. Digite o código seguro de coleta.');return; }
    setScanning(true);
    let stream:MediaStream|undefined;
    let video:HTMLVideoElement|undefined;
    try {
      stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
      video=document.createElement('video');video.srcObject=stream;video.muted=true;video.playsInline=true;
      await video.play();
      const detector=new Barcode({formats:['qr_code']});
      const until=Date.now()+20000;
      while(Date.now()<until){
        const values=await detector.detect(video);
        const raw=values[0]?.rawValue;
        if(raw){
          const [kind, orderId, code] = String(raw).split(':');
          if (kind === 'CECOLLECT' && orderId === delivery.id && /^[0-9]{6}$/.test(code || '')) {
            setCollectionInput(code);
            const result=await collectCourierOrder(delivery.id, code, 'qr');
            setCollectionMessage(result.message);
            if(result.success){toast.success(result.message);onChange();}else toast.warning(result.message);
          } else toast.error('QR Code não pertence a este pedido.');
          break;
        }
        await new Promise(resolve=>setTimeout(resolve,350));
      }
    } catch { toast.error('Não foi possível acessar a câmera. Digite o código seguro de coleta.'); }
    finally {stream?.getTracks().forEach(t=>t.stop());video?.remove();setScanning(false);}
  }
  async function collect() {
    if (collectionBusy) return;
    if (!/^[0-9]{6}$/.test(collectionInput.trim())) { toast.error('Informe o código de coleta de 6 dígitos.'); return; }
    setCollectionBusy(true);
    try {
      const response = await collectCourierOrder(delivery.id, collectionInput.trim());
      setCollectionMessage(response.message);
      if (response.success) { toast.success(response.message); onChange(); }
      else toast.warning(response.message);
    } catch {
      setCollectionMessage('Não foi possível validar a coleta. Verifique sua conexão e tente novamente.');
      toast.error('Falha na validação da coleta.');
    } finally { setCollectionBusy(false); }
  }

  const needsPickup = delivery.status === 'on_delivery';
  const storeAddress = fullDeliveryAddress(delivery.company?.address, delivery.company?.city, delivery.company?.state, delivery.company?.cep);
  const customerAddress = fullDeliveryAddress(delivery.delivery_address, delivery.delivery_city, delivery.delivery_state);
  const destination = needsPickup ? storeAddress : customerAddress;
  const links = destination ? routeLinks(destination, needsPickup
    ? { latitude: delivery.company?.latitude ?? null, longitude: delivery.company?.longitude ?? null }
    : { latitude: delivery.delivery_latitude ?? null, longitude: delivery.delivery_longitude ?? null }) : null;
  const phone = needsPickup ? delivery.company?.phone : delivery.client?.phone;

  async function finish() {
    if (deliveryCode.length !== codeLength) return;
    setBusy(true);
    try {
      await orderService.completeDelivery(delivery.id, deliveryCode);
      toast.success('Entrega concluída!');
      setCompleteOpen(false);
      setDeliveryCode('');
      onChange();
    } catch (error: any) {
      toast.error(error?.message || 'Não foi possível concluir a entrega.');
    } finally {
      setBusy(false);
    }
  }

  const overdue = delivery.delivery_due_at && new Date(delivery.delivery_due_at).getTime() < Date.now();

  return (
    <article className="rounded-xl border bg-card p-4 space-y-4" aria-label={`Entrega ${delivery.id.slice(0, 8)}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-xs text-muted-foreground">Pedido #{delivery.id.slice(0, 8)}</p>
          <h3 className="font-semibold">{delivery.company?.name || 'Estabelecimento'}</h3>
        </div>
        <span className="rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
          {needsPickup ? 'Ir buscar na loja' : 'Levar ao cliente'}
        </span>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <div className={`rounded-lg border p-3 ${needsPickup ? 'border-primary/40 bg-primary/5' : ''}`}>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">1 · Coleta na loja</p>
          <p className="mt-1 font-medium">{delivery.company?.name || 'Loja'}</p>
          <p className="mt-1 text-sm">{storeAddress || 'Endereço da loja indisponível'}</p>
          {delivery.company?.cep && <p className="text-xs text-muted-foreground">CEP {delivery.company.cep}</p>}
          {delivery.company?.phone && <a className="mt-2 inline-flex items-center gap-1 text-sm text-primary" href={phoneHref(delivery.company.phone)}>
            <Phone className="h-3.5 w-3.5" /> Ligar para a loja
          </a>}
        </div>
        <div className={`rounded-lg border p-3 ${!needsPickup ? 'border-primary/40 bg-primary/5' : ''}`}>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">2 · Entrega ao cliente</p>
          <p className="mt-1 font-medium">{delivery.client?.name || 'Cliente'}</p>
          <p className="mt-1 text-sm">{customerAddress || 'Endereço de entrega indisponível'}</p>
          {delivery.client?.phone && <a className="mt-2 inline-flex items-center gap-1 text-sm text-primary" href={phoneHref(delivery.client.phone)}>
            <Phone className="h-3.5 w-3.5" /> Ligar para o cliente
          </a>}
        </div>
      </div>

      {delivery.notes && <p className="rounded-lg bg-muted px-3 py-2 text-sm"><b>Observações:</b> {delivery.notes}</p>}
      {delivery.items?.length > 0 && <div className="text-sm">
        <p className="font-medium">Itens do pedido</p>
        <ul className="mt-1 space-y-0.5 text-muted-foreground">
          {delivery.items.map((item, index) => <li key={index}>
            {item.quantity}× {item.product?.name || 'Produto'}{item.notes ? ` — ${item.notes}` : ''}
          </li>)}
        </ul>
      </div>}

      <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
        <span>Taxa: <b className="text-foreground">{money(delivery.delivery_fee)}</b></span>
        <span>Pedido: {money(delivery.total_price)}</span>
        {delivery.delivery_due_at && <span className={overdue ? 'text-destructive' : ''}>
          <Clock className="mr-1 inline h-3 w-3" />Prazo: {new Date(delivery.delivery_due_at).toLocaleString('pt-BR')}
        </span>}
      </div>

      {needsPickup && <div className="rounded-lg border p-3 space-y-2">
        <p className="text-sm font-semibold">Confirmar coleta pelo pedido</p>
        <p className="text-xs text-muted-foreground">Escaneie o QR da comanda ou digite o código seguro de coleta impresso.</p>
        <form onSubmit={event => { event.preventDefault(); void collect(); }} className="flex flex-wrap gap-2">
          <Input aria-label="Código seguro de coleta" maxLength={6} inputMode="numeric" autoComplete="off" value={collectionInput}
            onChange={event => setCollectionInput(event.target.value.replace(/[^0-9]/g, ''))}
            className="min-w-32 flex-1 font-mono" />
          <Button type="submit" disabled={collectionBusy || !collectionInput.trim()}>{collectionBusy ? 'Validando...' : 'Confirmar coleta'}</Button>
        </form>
        <Button type="button" variant="outline" className="w-full" disabled={scanning||collectionBusy} onClick={()=>void scan()}>
          {scanning?'Lendo QR Code…':'Escanear QR Code do cupom (câmera)'}
        </Button>
        {collectionMessage && <p role="status" aria-live="polite" className="text-sm">{collectionMessage}</p>}
      </div>}

      <div className="flex flex-wrap gap-2">
        <Button onClick={() => setRouteOpen(true)} disabled={!links} className="flex-1 min-w-36">
          <Navigation className="mr-2 h-4 w-4" /> IR {needsPickup ? 'à loja' : 'ao cliente'}
        </Button>
        {phoneHref(phone) && <Button asChild variant="outline"><a href={phoneHref(phone)}><Phone className="mr-2 h-4 w-4" /> Ligar</a></Button>}
        {!needsPickup && <Button variant="outline" onClick={() => setCompleteOpen(true)}>
          <ShieldCheck className="mr-2 h-4 w-4" /> Concluir com código
        </Button>}
      </div>

      <Dialog open={routeOpen} onOpenChange={setRouteOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><MapPin className="h-4 w-4" /> Abrir rota</DialogTitle>
            <DialogDescription>Destino: {destination}. Confira o número antes de iniciar a navegação.</DialogDescription>
          </DialogHeader>
          {links && <div className="grid gap-2">
            <Button asChild><a href={links.google} target="_blank" rel="noopener noreferrer"><Navigation className="mr-2 h-4 w-4" /> Google Maps</a></Button>
            <Button asChild variant="outline"><a href={links.waze} target="_blank" rel="noopener noreferrer"><Truck className="mr-2 h-4 w-4" /> Waze</a></Button>
            <Button asChild variant="outline"><a href={links.apple} target="_blank" rel="noopener noreferrer">Apple Mapas</a></Button>
            <Button asChild variant="outline"><a href={links.system}>Outro app de mapas (Android)</a></Button>
          </div>}
        </DialogContent>
      </Dialog>

      <Dialog open={completeOpen} onOpenChange={setCompleteOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Confirmar entrega</DialogTitle>
            <DialogDescription>Digite o código de {codeLength} dígitos mostrado pelo cliente.</DialogDescription>
          </DialogHeader>
          <Input inputMode="numeric" autoComplete="one-time-code" maxLength={codeLength} value={deliveryCode}
            onChange={event => setDeliveryCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
            className="text-center font-mono text-xl tracking-widest" placeholder="000000" />
          <DialogFooter><Button onClick={finish} disabled={busy || deliveryCode.length !== codeLength}>Confirmar entrega</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </article>
  );
}
