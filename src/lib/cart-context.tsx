import React, { createContext, useContext, useState, useCallback, useEffect } from 'react';
import { CartItem, Product, ProductVariation, ProductAddon } from './types';

const CART_STORAGE_KEY = 'cidade-express-cart';

function saveCart(items: CartItem[], businessId: string | null) {
  try {
    localStorage.setItem(CART_STORAGE_KEY, JSON.stringify({ items, businessId }));
  } catch { /* storage cheio ou indisponível — silencia */ }
}

function loadCart(): { items: CartItem[]; businessId: string | null } {
  try {
    const raw = localStorage.getItem(CART_STORAGE_KEY);
    if (!raw) return { items: [], businessId: null };
    const parsed = JSON.parse(raw);
    return {
      items: Array.isArray(parsed.items) ? parsed.items : [],
      businessId: parsed.businessId ?? null,
    };
  } catch {
    return { items: [], businessId: null };
  }
}

interface CartContextType {
  items: CartItem[];
  businessId: string | null;
  addItem: (product: Product, variation?: ProductVariation, addons?: ProductAddon[], quantity?: number, notes?: string) => void;
  removeItem: (index: number) => void;
  updateQuantity: (index: number, quantity: number) => void;
  clearCart: () => void;
  subtotal: number;
  itemCount: number;
}

const CartContext = createContext<CartContextType | undefined>(undefined);

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<CartItem[]>(() => loadCart().items);
  const [businessId, setBusinessId] = useState<string | null>(() => loadCart().businessId);

  // Persiste no localStorage sempre que o carrinho mudar
  useEffect(() => {
    saveCart(items, businessId);
  }, [items, businessId]);

  const addItem = useCallback((product: Product, variation?: ProductVariation, addons: ProductAddon[] = [], quantity: number = 1, notes: string = '') => {
    setItems((prev) => {
      // Se o carrinho tiver itens de outra empresa, limpa
      if (businessId && businessId !== product.companyId) {
        setBusinessId(product.companyId);
        const basePrice = variation ? (product.price + variation.priceAdjustment) : product.price;
        const addonsTotal = addons.reduce((sum, a) => sum + a.price, 0);
        return [{
          product,
          quantity,
          selectedVariation: variation,
          selectedAddons: addons,
          notes: notes.trim() || undefined,
          totalPrice: (basePrice + addonsTotal) * quantity
        }];
      }
      setBusinessId(product.companyId);

      // Verificar se já existe um item idêntico (mesmo produto, variação e adicionais)
      const existingIndex = prev.findIndex((i) => {
        const sameProduct = i.product.id === product.id;
        const sameVariation = i.selectedVariation?.id === variation?.id;
        const addonCounts = (arr: ProductAddon[]) => arr.reduce<Record<string,number>>((acc,a)=>{
          acc[a.id]=(acc[a.id]||0)+1;return acc;
        },{});
        const previousCounts=addonCounts(i.selectedAddons||[]);
        const nextCounts=addonCounts(addons);
        const sameAddons=Object.keys(previousCounts).length===Object.keys(nextCounts).length &&
          Object.entries(previousCounts).every(([id,count])=>nextCounts[id]===count);
        const sameNotes = (i.notes || '') === notes.trim();
        
        return sameProduct && sameVariation && sameAddons && sameNotes;
      });

      const basePrice = variation ? (product.price + variation.priceAdjustment) : product.price;
      const addonsTotal = addons.reduce((sum, a) => sum + a.price, 0);
      const unitPrice = basePrice + addonsTotal;

      if (existingIndex >= 0) {
        const newItems = [...prev];
        const item = newItems[existingIndex];
        item.quantity += quantity;
        item.totalPrice = unitPrice * item.quantity;
        return newItems;
      }

      return [...prev, { 
        product, 
        quantity, 
        selectedVariation: variation, 
        selectedAddons: addons,
        notes: notes.trim() || undefined,
        totalPrice: unitPrice * quantity
      }];
    });
  }, [businessId]);

  const removeItem = useCallback((index: number) => {
    setItems((prev) => {
      const next = prev.filter((_, i) => i !== index);
      if (next.length === 0) setBusinessId(null);
      return next;
    });
  }, []);

  const updateQuantity = useCallback((index: number, quantity: number) => {
    if (quantity <= 0) {
      removeItem(index);
      return;
    }
    setItems((prev) => {
      const newItems = [...prev];
      const item = newItems[index];
      const basePrice = item.selectedVariation ? (item.product.price + item.selectedVariation.priceAdjustment) : item.product.price;
      const addonsTotal = item.selectedAddons?.reduce((sum, a) => sum + a.price, 0) || 0;
      
      item.quantity = quantity;
      item.totalPrice = (basePrice + addonsTotal) * quantity;
      return newItems;
    });
  }, [removeItem]);

  const clearCart = useCallback(() => {
    setItems([]);
    setBusinessId(null);
  }, []);

  const subtotal = items.reduce((sum, i) => sum + i.totalPrice, 0);
  const itemCount = items.reduce((sum, i) => sum + i.quantity, 0);

  return (
    <CartContext.Provider value={{ items, businessId, addItem, removeItem, updateQuantity, clearCart, subtotal, itemCount }}>
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used within CartProvider');
  return ctx;
}
