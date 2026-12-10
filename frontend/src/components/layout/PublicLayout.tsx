import { ReactNode } from 'react';
import Header from './Header';
import Footer from './Footer';
import DeferredPublicWidgets from './DeferredPublicWidgets';
import type { SocialMediaSettings } from '@/types';
import FloatingCart from '../cart/FloatingCart';
import DeferredCartSidebar from '../cart/DeferredCartSidebar';
import ScrollReveal from '../common/ScrollReveal';

interface PublicLayoutProps {
  children: ReactNode;
  socialMediaSettings?: SocialMediaSettings | null;
}

export function PublicLayout({ children, socialMediaSettings }: PublicLayoutProps) {
  return (
    <div className="site-public min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <a
        href="#main-content"
        className="fixed left-4 top-3 z-[100] -translate-y-20 rounded-md bg-white px-4 py-2 font-semibold text-slate-950 shadow-lg ring-2 ring-[var(--site-primary)] transition-transform focus:translate-y-0"
      >
        Skip to main content
      </a>
      <Header />
      <main id="main-content" className="flex-1" tabIndex={-1}>
        {children}
      </main>
      <Footer initialSocialSettings={socialMediaSettings} />
      <FloatingCart />
      <DeferredCartSidebar />
      <DeferredPublicWidgets />
      <ScrollReveal />
    </div>
  );
}

export default PublicLayout;
