'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { yupResolver } from '@hookform/resolvers/yup';
import * as yup from 'yup';
import { toast } from 'react-hot-toast';

import { useCart, useCartStore } from '@/store/cart.store';
import { useCustomer } from '@/store/customer.store';
import { OrderService, OrderCreateRequest } from '@/services/order.service';
import { ShippingRateService } from '@/services/shipping-rate.service';
import type { CouponValidateResponse } from '@/services/coupon.service';
import Layout from '@/components/layout/Layout';
import PayPalCheckout from '@/components/checkout/PayPalCheckout';
import OrderSummary from '@/components/checkout/OrderSummary';
import CheckoutForm from '@/components/checkout/CheckoutForm';
import { Order } from '@/types';
import { getErrorMessage } from '@/lib/errors';

import {
  CreditCardIcon,
  ShoppingBagIcon,
} from '@heroicons/react/24/outline';

// Validation schema
const checkoutSchema = yup.object({
  customer_name: yup.string().required('Name is required'),
  customer_email: yup.string().email('Invalid email').required('Email is required'),
  customer_phone: yup.string().required('Phone number is required'),
  shipping_address: yup.string().required('Shipping address is required'),
  shipping_country: yup.string().required('Shipping country is required'),
  billing_address: yup.string().required('Billing address is required'),
  notes: yup.string().defined().default(''),
});

export type CheckoutFormData = yup.InferType<typeof checkoutSchema>;

export default function CheckoutPage() {
  const router = useRouter();
  const { items, total, clearCart } = useCart();
  const [cartReady, setCartReady] = useState(false);
  useEffect(() => {
    setCartReady(useCartStore.persist.hasHydrated());
    return useCartStore.persist.onFinishHydration(() => setCartReady(true));
  }, []);
  const [shippingState, setShippingState] = useState<{ key: string; fee: number; error: string } | null>(null);
  const [shippingRetry, setShippingRetry] = useState(0);
  const { isAuthenticated, customer } = useCustomer();
  const [isProcessing, setIsProcessing] = useState(false);
  const [currentOrder, setCurrentOrder] = useState<Order | null>(null);
  const [step, setStep] = useState<'form' | 'payment' | 'success'>('form');
  const [appliedCoupon, setAppliedCoupon] = useState<CouponValidateResponse | null>(null);

  const [shippingCountries, setShippingCountries] = useState<Array<{ country_code: string; country_name: string; currency: string }>>([]);
  const [shippingRatesLoading, setShippingRatesLoading] = useState(true);
  const [freeShippingCountryCodes, setFreeShippingCountryCodes] = useState<string[]>([]);

  const {
    register,
    handleSubmit,
    formState: { errors },
    watch,
    setValue
  } = useForm<CheckoutFormData>({
    resolver: yupResolver(checkoutSchema),
    defaultValues: {
      customer_name: '',
      customer_email: '',
      customer_phone: '',
      shipping_address: '',
      shipping_country: '',
      billing_address: '',
      notes: '',
    }
  });

  // Watch for changes to auto-fill billing address
  const shippingAddress = watch('shipping_address');
  const shippingCountry = watch('shipping_country');
  const [sameAsShipping, setSameAsShipping] = useState(false);

  const totalWeightKg = items.reduce((sum, it) => {
    const rawWeight = Number((it.product as { weight?: number | null }).weight || 0);
    const unitWeight = rawWeight > 0 ? rawWeight : 0.5;
    return sum + unitWeight * Number(it.quantity || 0);
  }, 0);

  // Guest checkout is enabled: prefill details only when signed in.
  useEffect(() => {
    if (isAuthenticated && customer) {
      setValue('customer_name', customer.full_name);
      setValue('customer_email', customer.email);
      setValue('customer_phone', customer.phone || '');
      if (customer.address) {
        setValue('shipping_address', customer.address);
        setValue('billing_address', customer.address);
      }
    }
  }, [isAuthenticated, customer, router, setValue]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [countries, freeCountries] = await Promise.all([
          ShippingRateService.publicCountries(),
          ShippingRateService.publicFreeShippingCountries().catch(() => []),
        ]);
        if (!alive) return;
        setShippingCountries(countries);
        if (Array.isArray(countries) && countries.some((c: { country_code: string }) => String(c.country_code || '').toUpperCase() === 'US')) {
          setValue('shipping_country', 'US', { shouldValidate: false });
        }
        setFreeShippingCountryCodes(freeCountries.map((c) => c.country_code));
      } catch {
        if (!alive) return;
        setShippingCountries([]);
      } finally {
        if (alive) setShippingRatesLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [setValue]);

  const shippingKey = `${shippingCountry}:${totalWeightKg}`;
  const shippingReady = Boolean(shippingCountry && shippingState?.key === shippingKey && !shippingState.error);
  const shippingFee = shippingState?.key === shippingKey ? shippingState.fee : 0;
  const shippingError = shippingState?.key === shippingKey ? shippingState.error : '';

  useEffect(() => {
    let alive = true;
    if (!shippingCountry || totalWeightKg <= 0) return;
    ShippingRateService.quote(shippingCountry, totalWeightKg).then((quote) => {
      const fee = Number(quote.shipping_fee);
      if (!Number.isFinite(fee) || fee < 0) throw new Error('Invalid shipping quote');
      if (alive) setShippingState({ key: shippingKey, fee, error: '' });
    }).catch(() => {
      if (alive) setShippingState({ key: shippingKey, fee: 0, error: 'Shipping quote unavailable. Please retry.' });
    });
    return () => { alive = false; };
  }, [shippingCountry, totalWeightKg, shippingKey, shippingRetry]);

  useEffect(() => {
    if (cartReady && items.length === 0 && step !== 'success') {
      router.push('/');
      toast.error('Your cart is empty');
    }
  }, [cartReady, items.length, router, step]);

  // Auto-fill billing address when "Same as shipping" is checked
  useEffect(() => {
    if (sameAsShipping) {
      setValue('billing_address', shippingAddress || '', { shouldValidate: Boolean(shippingAddress) });
    }
  }, [sameAsShipping, shippingAddress, setValue]);

  const createOrder = async (formData: CheckoutFormData): Promise<Order> => {
    const orderData: OrderCreateRequest = {
      customer_name: formData.customer_name,
      customer_email: formData.customer_email,
      customer_phone: formData.customer_phone,
      shipping_address: formData.shipping_address,
      shipping_country: formData.shipping_country,
      billing_address: formData.billing_address,
      notes: formData.notes || '',
      coupon_code: appliedCoupon?.valid ? appliedCoupon.code : undefined,
      items: items.map(item => ({
        product_id: item.product.id,
        quantity: item.quantity,
        unit_price: item.product.price,
      })),
    };

    return await OrderService.createOrder(orderData);
  };

  const onSubmit = async (formData: CheckoutFormData) => {
    if (!shippingReady) {
      toast.error('Please obtain a valid shipping quote before placing the order.');
      return;
    }
    setIsProcessing(true);

    try {
      const order = await createOrder(formData);
      setCurrentOrder(order);
      setStep('payment');
      toast.success('Order created successfully! Please complete payment.');
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, 'Failed to create order'));
    } finally {
      setIsProcessing(false);
    }
  };

  const handlePaymentSuccess = async (paidOrder: Order) => {
    if (!currentOrder) return;

    setIsProcessing(true);

    try {
      // The backend has already captured and verified the payment.
      setCurrentOrder(paidOrder);

      // Mark success first to avoid empty-cart redirect effect.
      setStep('success');
      clearCart();

      toast.success('Payment completed successfully!');
      if (isAuthenticated) {
        router.replace('/account/orders');
      }
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, 'Payment processing failed'));
    } finally {
      setIsProcessing(false);
    }
  };

  const handlePaymentError = (error: unknown) => {
    console.error('Payment error:', error);
    toast.error('Payment failed. Please try again.');
  };

  if (!cartReady) return <Layout><p role="status" className="p-8">Loading cart…</p></Layout>;

  if (cartReady && items.length === 0 && step !== 'success') {
    return null; // Will redirect in useEffect
  }

  return (
    <Layout>
      <div className="site-page-shell min-h-screen py-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="mb-8">
            <span className="site-chip">Secure checkout</span>
            <h1 className="mt-3 text-3xl font-bold text-slate-950 sm:text-4xl">Complete your parts order</h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">
              Confirm shipping details, review the order, and complete payment through the configured PayPal flow.
            </p>
          </div>

          {/* Progress Steps */}
          <div className="mb-8">
            <div className="site-toolbar flex flex-wrap items-center justify-center gap-3 px-4 py-3">
              <div className="flex items-center">
                <div className={`site-progress-step ${step === 'form' ? 'site-progress-step-active' : step === 'payment' || step === 'success' ? 'site-progress-step-done' : ''}`}>
                  1
                </div>
                <span className="ml-2 text-sm font-semibold text-slate-700">Order Details</span>
              </div>
              <div className={`site-progress-line ${step === 'payment' || step === 'success' ? 'site-progress-line-active' : ''}`} />
              <div className="flex items-center">
                <div className={`site-progress-step ${step === 'payment' ? 'site-progress-step-active' : step === 'success' ? 'site-progress-step-done' : ''}`}>
                  2
                </div>
                <span className="ml-2 text-sm font-semibold text-slate-700">Payment</span>
              </div>
              <div className={`site-progress-line ${step === 'success' ? 'site-progress-line-active' : ''}`} />
              <div className="flex items-center">
                <div className={`site-progress-step ${step === 'success' ? 'site-progress-step-done' : ''}`}>
                  3
                </div>
                <span className="ml-2 text-sm font-semibold text-slate-700">Complete</span>
              </div>
            </div>
          </div>

          {!isAuthenticated && step === 'form' && (
            <div className="mb-6 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">
              <span>Guest checkout is enabled — no account required to complete your order.</span>
              <Link prefetch={false} href="/login?returnUrl=/checkout" className="font-semibold underline text-blue-700 hover:text-blue-800">
                Already have an account? Sign in
              </Link>
            </div>
          )}

          {step === 'form' && shippingCountry && !shippingReady && (
            <div role="status" className="mb-4 rounded border p-4">
              <p>{shippingError || 'Calculating shipping…'}</p>
              {shippingError && <button type="button" className="underline" onClick={() => {
                setShippingState(null);
                setShippingRetry((value) => value + 1);
              }}>Retry shipping quote</button>}
            </div>
          )}
          {step === 'form' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
              {/* Checkout Form */}
              <div className="site-panel p-6">
                <CheckoutForm
                  register={register}
                  errors={errors}
                  onSubmit={handleSubmit(onSubmit)}
                  isProcessing={isProcessing || !shippingReady}
                  sameAsShipping={sameAsShipping}
                  setSameAsShipping={setSameAsShipping}
					shippingRates={shippingCountries}
					shippingRatesLoading={shippingRatesLoading}
					shippingCountryValue={shippingCountry}
					onShippingCountryChange={(cc) => setValue('shipping_country', cc, { shouldDirty: true, shouldValidate: true })}
                />
              </div>

              {/* Order Summary */}
              <div className="site-panel p-6">
                <OrderSummary
                  items={items}
                  total={total}
					shippingFee={shippingFee}
                  onCouponApplied={setAppliedCoupon}
                  appliedCoupon={appliedCoupon}
                  customerEmail={watch('customer_email')}
                  freeShippingCountryCodes={freeShippingCountryCodes}
                  shippingCountry={shippingCountry}
                />
              </div>
            </div>
          )}

          {step === 'payment' && currentOrder && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
              {/* Payment Section */}
              <div className="site-panel p-6">
                <div className="flex items-center mb-6">
                  <CreditCardIcon className="h-6 w-6 text-blue-800 mr-2" />
                  <h2 className="text-xl font-semibold text-gray-900">Payment</h2>
                </div>

                <div className="mb-6 p-4 bg-blue-50 rounded-lg">
                  <h3 className="font-medium text-blue-900 mb-2">Order #{currentOrder.order_number}</h3>
                  <p className="text-blue-700 text-sm">
                    Total Amount: <span className="font-semibold">${currentOrder.total_amount.toFixed(2)}</span>
                  </p>
                </div>

                <PayPalCheckout
                  orderId={currentOrder.id}
                  amount={currentOrder.total_amount}
                  currency="USD"
                  onSuccess={handlePaymentSuccess}
                  onError={handlePaymentError}
                  disabled={isProcessing}
                />

                {isProcessing && (
                  <div className="mt-4 flex items-center justify-center text-gray-500">
                    <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-blue-800 mr-2"></div>
                    Processing payment...
                  </div>
                )}
              </div>

              {/* Order Summary */}
              <div className="site-panel p-6">
                <OrderSummary
                  items={items}
                  total={currentOrder.subtotal_amount}
                  shippingFee={Number(currentOrder.shipping_fee || 0)}
                  shippingCountry={currentOrder.shipping_country || shippingCountry}
                  freeShippingCountryCodes={freeShippingCountryCodes}
                  appliedCoupon={currentOrder.coupon_code ? {
                    valid: true,
                    code: currentOrder.coupon_code,
                    discount_amount: currentOrder.discount_amount,
                    final_amount: currentOrder.total_amount
                    ,message: ''
                  } : null}
                  readonly
                />
              </div>
            </div>
          )}

          {step === 'success' && currentOrder && (
            <div className="max-w-2xl mx-auto text-center">
              <div className="site-panel p-8">
                <div className="flex items-center justify-center w-16 h-16 bg-green-100 rounded-full mx-auto mb-6">
                  <ShoppingBagIcon className="h-8 w-8 text-green-600" />
                </div>

                <h1 className="text-2xl font-bold text-gray-900 mb-4">
                  Order Completed Successfully!
                </h1>

                <p className="text-gray-600 mb-6">
                  Thank you for your order. We have received your payment and will process your order shortly.
                </p>

                  <div className="site-form-muted-box p-4 mb-6">
                  <div className="grid grid-cols-2 gap-4 text-sm">
                    <div>
                      <span className="text-gray-500">Order Number:</span>
                      <div className="font-semibold">{currentOrder.order_number}</div>
                    </div>
                    <div>
                      <span className="text-gray-500">Total Amount:</span>
                      <div className="font-semibold">${currentOrder.total_amount.toFixed(2)}</div>
                    </div>
                  </div>
                </div>

                <div className="space-y-3">
                  {isAuthenticated ? (
                  <button
                    onClick={() => router.push('/account/orders')}
                    className="site-primary-action site-buy-action w-full px-4 py-2.5 text-sm"
                  >
                    View My Orders
                  </button>
                  ) : (
                  <button
                    onClick={() => router.push(`/track-order?order=${encodeURIComponent(currentOrder.order_number)}`)}
                    className="w-full bg-amber-600 text-white py-2 px-4 rounded-md hover:bg-amber-700 transition duration-200"
                  >
                    Track This Order
                  </button>
                  )}

                  <button
                    onClick={() => router.push('/')}
                    className="w-full bg-gray-100 text-gray-700 py-2 px-4 rounded-md hover:bg-gray-200 transition duration-200"
                  >
                    Continue Shopping
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </Layout>
  );
}
