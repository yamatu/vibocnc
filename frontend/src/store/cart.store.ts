import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { hasProductPrice } from '@/lib/utils';
import { trackAnalyticsEvent } from '@/lib/analytics-tracker';
import type { Product, CartItem } from '@/types';

/** Upper bound for a single cart line; protects against typos like 10000 in the qty field. */
export const CART_MAX_QUANTITY = 999;

/** Last add-to-cart event; drives the floating cart's "Added to cart" card and fly animation. */
export interface CartAddedEvent {
  product: Product;
  /** Quantity added by this action. */
  quantity: number;
  /** Quantity of this product now in the cart. */
  lineQuantity: number;
  /** Timestamp, so adding the same product twice still triggers a new event. */
  at: number;
}

interface CartState {
  items: CartItem[];
  isOpen: boolean;
  total: number;
  itemCount: number;
  lastAdded: CartAddedEvent | null;
}

interface CartActions {
  addItem: (product: Product, quantity?: number) => void;
  removeItem: (productId: number) => void;
  /** Put a previously removed line back (used by "Undo"), silently and at its old position. */
  restoreItem: (item: CartItem, index?: number) => void;
  updateQuantity: (productId: number, quantity: number) => void;
  clearCart: () => void;
  toggleCart: () => void;
  openCart: () => void;
  closeCart: () => void;
  clearLastAdded: () => void;
  calculateTotal: () => void;
  getItemQuantity: (productId: number) => number;
  isInCart: (productId: number) => boolean;
}

export const useCartStore = create<CartState & CartActions>()(
  persist(
    (set, get) => ({
      // State
      items: [],
      isOpen: false,
      total: 0,
      itemCount: 0,
      lastAdded: null,

      // Actions
      addItem: (product, quantity = 1) => {
        if (!hasProductPrice(product)) {
          void import('react-hot-toast').then(({ toast }) => toast.error('Please contact us for a quote before ordering this product.'));
          return;
        }

        const addQty = Math.max(1, Math.floor(Number(quantity) || 1));
        const { items } = get();
        const existingItem = items.find(item => item.product.id === product.id);
        let lineQuantity: number;

        if (existingItem) {
          lineQuantity = Math.min(CART_MAX_QUANTITY, existingItem.quantity + addQty);
          set(state => ({
            items: state.items.map(item =>
              item.product.id === product.id
                ? { ...item, quantity: lineQuantity }
                : item
            )
          }));
        } else {
          lineQuantity = Math.min(CART_MAX_QUANTITY, addQty);
          set(state => ({
            items: [...state.items, { product, quantity: lineQuantity }]
          }));
        }

        // Feedback is shown by the floating cart (bottom-right), not a toast.
        set({ lastAdded: { product, quantity: addQty, lineQuantity, at: Date.now() } });
        get().calculateTotal();
        trackAnalyticsEvent('add_to_cart', {
          props: {
            slug: product.slug || product.sku || '',
            sku: product.sku || '',
            name: product.name || product.sku || '',
            quantity: addQty,
          },
          value: (Number(product.price) || 0) * addQty,
        });
      },

      removeItem: (productId) => {
        set(state => ({
          items: state.items.filter(item => item.product.id !== productId)
        }));

        get().calculateTotal();
      },

      restoreItem: (item, index) => {
        if (!item || !hasProductPrice(item.product)) return;
        set(state => {
          if (state.items.some(i => i.product.id === item.product.id)) return state;
          const next = [...state.items];
          const at = typeof index === 'number' && index >= 0 && index <= next.length ? index : next.length;
          next.splice(at, 0, item);
          return { items: next };
        });
        get().calculateTotal();
      },

      updateQuantity: (productId, quantity) => {
        if (quantity <= 0) {
          get().removeItem(productId);
          return;
        }

        const safeQuantity = Math.min(CART_MAX_QUANTITY, Math.floor(quantity));

        set(state => ({
          items: state.items.map(item =>
            item.product.id === productId
              ? { ...item, quantity: safeQuantity }
              : item
          )
        }));

        get().calculateTotal();
      },

      clearCart: () => {
        set({
          items: [],
          total: 0,
          itemCount: 0,
          lastAdded: null,
        });
      },

      toggleCart: () => {
        set(state => ({ isOpen: !state.isOpen, lastAdded: state.isOpen ? state.lastAdded : null }));
      },

      openCart: () => {
        set({ isOpen: true, lastAdded: null });
      },

      closeCart: () => {
        set({ isOpen: false });
      },

      clearLastAdded: () => {
        set({ lastAdded: null });
      },

      calculateTotal: () => {
        const { items } = get();
        const total = items.reduce((sum, item) => {
          return sum + (item.product.price * item.quantity);
        }, 0);
        const itemCount = items.reduce((sum, item) => sum + item.quantity, 0);

        set({ total, itemCount });
      },

      getItemQuantity: (productId) => {
        const { items } = get();
        const item = items.find(item => item.product.id === productId);
        return item ? item.quantity : 0;
      },

      isInCart: (productId) => {
        const { items } = get();
        return items.some(item => item.product.id === productId);
      },
    }),
    {
      name: 'cart-storage',
      partialize: (state) => ({
        items: state.items,
        total: state.total,
        itemCount: state.itemCount
      }),
      onRehydrateStorage: () => (state) => {
        // Strip unpriced items saved by older versions, then recalculate totals.
        if (state) {
          const validItems = state.items.filter((item) => hasProductPrice(item?.product));
          if (validItems.length !== state.items.length) {
            state.items = validItems;
          }
          state.calculateTotal();
        }
      },
    }
  )
);

// Selectors
export const useCart = () => {
  const store = useCartStore();
  return {
    items: store.items,
    isOpen: store.isOpen,
    total: store.total,
    itemCount: store.itemCount,
    addItem: store.addItem,
    removeItem: store.removeItem,
    restoreItem: store.restoreItem,
    updateQuantity: store.updateQuantity,
    clearCart: store.clearCart,
    toggleCart: store.toggleCart,
    openCart: store.openCart,
    closeCart: store.closeCart,
    getItemQuantity: store.getItemQuantity,
    isInCart: store.isInCart,
  };
};

// Helper hooks
export const useCartItems = () => useCartStore((state) => state.items);
export const useCartTotal = () => useCartStore((state) => state.total);
export const useCartItemCount = () => useCartStore((state) => state.itemCount);
export const useCartOpen = () => useCartStore((state) => state.isOpen);
