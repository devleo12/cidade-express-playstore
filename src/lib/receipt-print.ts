import officialLogoSvg from "@/assets/cidade-express-oficial.svg?raw";
/** Impressão de comanda não fiscal. O navegador pode exigir confirmação de impressão. */
export type ReceiptPaper = '58' | '80';
export interface ReceiptSettings { enabled: boolean; paper: ReceiptPaper; copies: number; }
export const receiptDefaults: ReceiptSettings = { enabled: false, paper: '80', copies: 1 };
export function getReceiptSettings(companyId: string): ReceiptSettings {
  try { const value = JSON.parse(localStorage.getItem(`ce-receipt-${companyId}`) || '{}');
    return { enabled: value.enabled === true, paper: value.paper === '58' ? '58' : '80', copies: Math.max(1, Math.min(3, Number(value.copies) || 1)) }; }
  catch { return { ...receiptDefaults }; }
}
export function saveReceiptSettings(companyId: string, settings: ReceiptSettings) {
  localStorage.setItem(`ce-receipt-${companyId}`, JSON.stringify(settings));
}
export function getReceiptDeviceId(): string {
  const key='ce-receipt-device-id';
  let id=localStorage.getItem(key);
  if(!id){id=crypto.randomUUID();localStorage.setItem(key,id);}
  return id;
}
const safe = (text: unknown) => String(text ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
const money = (v: unknown) => Number(v || 0).toLocaleString('pt-BR', { style:'currency', currency:'BRL' });
const officialLogo = officialLogoSvg.replace(/<\?xml[^>]*>/g, "").replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
const methods: Record<string,string> = { pix:'PIX online',card:'Cartão online',credit_card:'Cartão online',cash_on_delivery:'Dinheiro na entrega',card_on_delivery:'Maquininha na entrega' };
export interface PrintableOrder {
 id:string;created_at:string;total_price:number;delivery_fee:number;delivery_address?:string;notes?:string;
 fulfillment_type?:string;payment_method?:string;payment_status?:string; processing_fee?:number; payment_total?:number; pickup_qr_svg?:string;pickup_collection_code?:string;
 client?:{name?:string;phone?:string};
 items:{quantity:number;price:number;notes?:string|null;addons?:unknown[];product?:{name?:string}}[];
}
export interface ReceiptCompany { name:string;address?:string;city?:string;state?:string;phone?:string;cnpj?:string; }
export function receiptHtml(order: PrintableOrder, company: ReceiptCompany, paper: ReceiptPaper): string {
 const items = order.items.map(it=> `<div class="item"><div><strong>${safe(it.quantity)}x ${safe(it.product?.name || 'Produto')}</strong></div><div class="line"><span>${money(it.price)} un.</span><strong>${money(Number(it.price)*Number(it.quantity))}</strong></div>${it.notes?.trim()?`<p class="item-notes"><b>OBS. ITEM:</b> ${safe(it.notes)}</p>`:''}</div>`).join('');
 const date=new Date(order.created_at).toLocaleString('pt-BR');
 const addr=[company.address,company.city,company.state].filter(Boolean).join(' - ');
 const fee=Math.max(0,Number(order.processing_fee||0));
 const charged=Number(order.payment_total ?? (Number(order.total_price)+fee));
 const pickupSection=order.fulfillment_type==='delivery' && order.pickup_qr_svg ? `<hr class="rule"><h2 class="center">QR SEGURO DE COLETA</h2><p class="center total">${safe(order.pickup_collection_code)}</p><div class="pickup-qr">${order.pickup_qr_svg}</div><p class="center muted">Mostre este QR ao entregador no momento da retirada.</p>` : '';
 return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Comanda ${safe(order.id.slice(0,8))}</title><style>
 @page{size:auto;margin:0}*{box-sizing:border-box}html{margin:0;padding:0;background:#fff}body{position:relative;display:block;float:none!important;transform:none!important;left:auto!important;right:auto!important;margin:0 auto!important;width:${paper==='58'?'46':'68'}mm!important;min-width:0!important;max-width:${paper==='58'?'46':'68'}mm!important;padding:3mm 1mm 7mm!important;background:#fff;color:#000;overflow:visible!important;white-space:normal;font:normal ${paper==='58'?'10':'12'}px/1.35 Arial,sans-serif;overflow-wrap:break-word;word-break:normal}.receipt{width:100%!important;max-width:100%!important;margin:0 auto!important;overflow:visible!important}.receipt *{max-width:100%}.line span,.line strong{overflow-wrap:break-word;word-break:normal}.line strong{white-space:nowrap}.item{break-inside:avoid;page-break-inside:avoid}.logo-svg svg{display:block;width:100%;height:auto;max-height:20mm;overflow:visible}.logo-svg{width:70%;max-width:42mm;margin:0 auto 4px;filter:grayscale(1) contrast(2)}h1{font-size:15px;margin:0;font-weight:900}h2{font-size:11px;margin:6px 0 3px}p{margin:2px 0}.center{text-align:center}.muted{font-size:10px}.line{display:flex;justify-content:space-between;gap:3px;align-items:flex-start}.line>*{min-width:0}.line span{flex:1 1 auto}.line strong{flex:0 0 auto}.rule{border:0;border-top:1px dashed #000;margin:6px 0}.item{padding:4px 0;border-bottom:1px dotted #777}.item-notes{margin:4px 0;padding:4px 2px;border-left:2px solid #000;font-size:11px;font-weight:600;white-space:pre-wrap}.total{font-size:11px;font-weight:800;letter-spacing:-.15px}.total strong{font-variant-numeric:tabular-nums;white-space:nowrap;word-break:keep-all}.status{border:1px solid #000;padding:4px;text-align:center;font-weight:bold}.pickup-qr{display:flex;justify-content:center;margin:7px auto}.pickup-qr svg{display:block;width:26mm!important;height:26mm!important;max-width:100%;overflow:visible}.footer{margin-top:9px;text-align:center;font-size:10px}@media screen{html{background:#eee}body{background:white;border:1px solid #ddd;margin:12px auto!important}}@media print{html,body{margin:0 auto!important;padding-top:2mm!important;-webkit-print-color-adjust:exact;print-color-adjust:exact}}
 </style></head><body><main class="receipt"><div class="center"><div class="logo-svg" role="img" aria-label="Cidade Express">${officialLogo}</div><h1>${safe(company.name)}</h1><p>${safe(addr)}</p><p>${safe(company.phone)}</p>${company.cnpj?`<p>CNPJ: ${safe(company.cnpj)}</p>`:''}</div><hr class="rule"><div class="status">COMANDA / PEDIDO — NÃO FISCAL</div><p><b>Pedido:</b> #${safe(order.id.slice(0,8).toUpperCase())}</p><p><b>Data:</b> ${safe(date)}</p><p><b>Cliente:</b> ${safe(order.client?.name || 'Não informado')}</p>${order.client?.phone?`<p><b>Telefone:</b> ${safe(order.client.phone)}</p>`:''}<hr class="rule"><h2>ITENS DO PEDIDO</h2>${items}<hr class="rule"><div class="line"><span>Subtotal</span><span>${money(Number(order.total_price)-Number(order.delivery_fee||0))}</span></div><div class="line"><span>Entrega</span><span>${money(order.delivery_fee)}</span></div><hr class="rule"><div class="line"><span>Total dos itens e entrega</span><span>${money(order.total_price)}</span></div>${fee>0?`<div class="line"><span>Taxa de serviço</span><span>${money(fee)}</span></div>`:''}<hr class="rule"><div class="line total"><span>TOTAL COBRADO</span><span>${money(charged)}</span></div><p><b>Pagamento:</b> ${safe(methods[order.payment_method||''] || order.payment_method || 'Não informado')}</p><p><b>Situação:</b> ${safe(order.payment_status==='paid'?'Pago':'A confirmar')}</p>${order.fulfillment_type==='delivery'?`<hr class="rule"><h2>ENDEREÇO DE ENTREGA</h2><p>${safe(order.delivery_address || 'Endereço não informado')}</p>`:''}${order.notes?`<hr class="rule"><h2>OBSERVAÇÕES</h2><p>${safe(order.notes)}</p>`:''}${pickupSection}<div class="footer">Emitido pelo Cidade Express<br>Comanda sem valor fiscal<br>${safe(date)}</div></main></body></html>`;
}
export function printReceipt(order:PrintableOrder, company:ReceiptCompany, paper:ReceiptPaper):boolean {
 return printReceiptDocument(receiptHtml(order,company,paper),paper);
}

function printReceiptDocument(html:string,paper:ReceiptPaper):boolean {
 // A zero-size iframe clips long receipts in Chromium and in POS drivers.
 // Keep the print frame off-screen, but give it a real width and the complete content height.
 const frame=document.createElement('iframe');
 frame.setAttribute('title','Impressão de comanda Cidade Express');
 frame.setAttribute('aria-hidden','true');
 const widthPx=Math.ceil(Number(paper)*96/25.4);
 frame.style.cssText=`position:fixed;left:-10000px;top:0;width:${widthPx}px;height:1200px;border:0;pointer-events:none;z-index:-1;`;
 document.body.appendChild(frame);
 const doc=frame.contentDocument;
 if(!doc){frame.remove();return false;}
 doc.open();doc.write(html);doc.close();
 let printed=false;
 const print=()=>{
   if(printed)return;
   printed=true;
   try {
     const h=Math.max(doc.body.scrollHeight,doc.documentElement.scrollHeight,500);
     frame.style.height=`${h+100}px`;
     frame.contentWindow?.focus();
     frame.contentWindow?.print();
   } catch(e){console.error('Impressão não disponível',e);}
   window.setTimeout(()=>frame.remove(),60000);
 };
 if(doc.fonts?.ready){void doc.fonts.ready.then(()=>window.setTimeout(print,80),print);}
 else window.setTimeout(print,100);
 return true;
}

/** Envios é uma operação avulsa, não um pedido do marketplace. A comanda
 * mostra os valores DECLARADOS e não inventa pagamentos ou total cobrado. */
export interface PrintableShippingRequest {
  id: string;
  created_at: string;
  external_reference?: string | null;
  product_description: string;
  quantity: number;
  merchandise_value?: number | null;
  merchandise_payment_method?: string | null;
  delivery_fee_payment_method?: string | null;
  delivery_fee_payer?: string | null;
  package_type?: string | null;
  package_weight_kg?: number | null;
  recipient_name: string;
  recipient_phone?: string | null;
  pickup_address?: string | null;
  delivery_address: string;
  quoted_fee: number;
  route_distance_km?: number | null;
  notes?: string | null;
  pickup_code?: string | null;
  pickup_qr_svg?: string | null;
}
const shippingProductPaymentLabels:Record<string,string>={
  already_paid:'Pagamento já realizado (informado pela loja)',
  cash_on_delivery:'Dinheiro na entrega',card_on_delivery:'Cartão na entrega',
  pix_on_delivery:'Pix na entrega',
};
const shippingFreightPaymentLabels:Record<string,string>={
  company_account:'Conta da loja',cash_on_delivery:'Dinheiro na entrega',
  pix_on_delivery:'Pix na entrega',
};
const shippingPackageLabels:Record<string,string>={
  parcel:'Pacote',document:'Documento',food:'Alimento',fragile:'Frágil',other:'Outro',
};
/** Não inserir delivery_code no papel: somente o destinatário deve conhecê-lo. */
export function shippingReceiptHtml(request:PrintableShippingRequest,company:ReceiptCompany,paper:ReceiptPaper):string {
 const date = new Date(request.created_at).toLocaleString('pt-BR');
 const address = [company.address,company.city,company.state].filter(Boolean).join(' - ');
 const width = paper==='58'?'46':'68';
 const font = paper==='58'?'10':'12';
 const merchandise = request.merchandise_value==null?null:Number(request.merchandise_value);
 const pickup = request.pickup_code
  ? `<hr><h2 class="center">CÓDIGO DE COLETA — ENTREGADOR</h2><p class="center big">${safe(request.pickup_code)}</p>${request.pickup_qr_svg?`<div class="qr">${request.pickup_qr_svg}</div>`:''}<p class="center small">Código exclusivo para retirar o pacote na loja. Não entregar ao destinatário.</p>`
  : `<hr><p class="center small">Código de coleta disponível na comanda original, emitida na criação do envio.</p>`;
 return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Envio ${safe(request.id.slice(0,8))}</title><style>
 @page{size:auto;margin:0}*{box-sizing:border-box}html{margin:0;padding:0}body{position:relative;display:block;float:none!important;transform:none!important;margin:0 auto!important;width:${width}mm!important;max-width:${width}mm!important;min-width:0!important;padding:3mm 1mm 7mm!important;background:#fff;color:#000;font:normal ${font}px/1.4 Arial,sans-serif;overflow-wrap:anywhere;overflow:visible!important}main{width:100%;overflow:visible}.logo svg{display:block;width:100%;height:auto;max-height:19mm}.logo{width:70%;max-width:42mm;margin:0 auto 5px;filter:grayscale(1) contrast(2)}h1{font-size:15px;margin:2px 0}h2{font-size:11px;margin:8px 0 3px}p{margin:3px 0}.center{text-align:center}.small{font-size:10px}.big{font-size:18px;font-weight:900;letter-spacing:1px}.line{display:flex;align-items:start;justify-content:space-between;gap:5px}.line>*{min-width:0}.line b{white-space:nowrap}hr{border:0;border-top:1px dashed #000;margin:7px 0}.tag{border:1px solid #111;padding:5px;text-align:center;font-weight:900}.qr{display:flex;justify-content:center;margin:7px auto}.qr svg{width:27mm!important;height:27mm!important;max-width:100%}.footer{margin-top:9px;font-size:10px;text-align:center}.wrap{overflow-wrap:anywhere}@media print{body{margin:0 auto!important;padding-top:2mm!important;-webkit-print-color-adjust:exact;print-color-adjust:exact}}@media screen{html{background:#eee}body{border:1px solid #ccc;margin:12px auto!important}}
 </style></head><body><main><div class="center"><div class="logo">${officialLogo}</div><h1>${safe(company.name)}</h1><p>${safe(address)}</p><p>${safe(company.phone)}</p>${company.cnpj?`<p>CNPJ: ${safe(company.cnpj)}</p>`:''}</div><hr><div class="tag">CIDADE EXPRESS ENVIOS — NÃO FISCAL</div><p><b>Envio:</b> #${safe(request.id.slice(0,8).toUpperCase())}</p>${request.external_reference?`<p><b>Referência:</b> ${safe(request.external_reference)}</p>`:''}<p><b>Data:</b> ${safe(date)}</p><hr><h2>PRODUTO / CONTEÚDO</h2><p><b>${safe(request.quantity)}x ${safe(request.product_description)}</b></p><p><b>Embalagem:</b> ${safe(shippingPackageLabels[request.package_type||'']||request.package_type||'Não informado')}${request.package_weight_kg?` · ${safe(request.package_weight_kg)} kg`:''}</p>${merchandise!=null&&Number.isFinite(merchandise)?`<div class="line"><span>Valor da mercadoria informado</span><b>${money(merchandise)}</b></div>`:''}<p><b>Pagamento da mercadoria:</b> ${safe(shippingProductPaymentLabels[request.merchandise_payment_method||'']||request.merchandise_payment_method||'Não informado')}</p><hr><h2>COLETA</h2><p>${safe(request.pickup_address||address||'Endereço da loja')}</p><h2>DESTINATÁRIO</h2><p><b>${safe(request.recipient_name)}</b></p>${request.recipient_phone?`<p>${safe(request.recipient_phone)}</p>`:''}<p>${safe(request.delivery_address)}</p><hr><h2>FRETE</h2><div class="line"><span>Taxa de entrega</span><b>${money(request.quoted_fee)}</b></div><p><b>Responsável:</b> ${request.delivery_fee_payer==='recipient'?'Destinatário':'Loja'}</p><p><b>Acerto:</b> ${safe(shippingFreightPaymentLabels[request.delivery_fee_payment_method||'']||request.delivery_fee_payment_method||'Não informado')}</p>${request.route_distance_km!=null?`<p><b>Distância:</b> ${safe(Number(request.route_distance_km).toFixed(2))} km</p>`:''}${request.notes?`<hr><h2>OBSERVAÇÕES DO ENVIO</h2><p>${safe(request.notes)}</p>`:''}${pickup}<div class="footer">Comanda operacional · Documento sem valor fiscal<br>Gerado pelo Cidade Express · ${safe(date)}</div></main></body></html>`;
}
export function printShippingReceipt(request:PrintableShippingRequest,company:ReceiptCompany,paper:ReceiptPaper):boolean {
 return printReceiptDocument(shippingReceiptHtml(request,company,paper),paper);
}
