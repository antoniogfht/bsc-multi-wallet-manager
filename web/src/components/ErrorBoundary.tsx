import { Component } from 'react';
import type { ReactNode } from 'react';
import { say, tr } from '../lib/i18n.ts';
import { Button, Notice } from './ui.tsx';

/** An interface error does not affect the backend. Say so clearly instead of leaving a blank screen. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { message: string | null }> {
  override state = { message: null as string | null };

  static getDerivedStateFromError(error: unknown): { message: string } {
    return { message: error instanceof Error ? error.message : String(error) };
  }

  override render(): ReactNode {
    if (this.state.message === null) return this.props.children;
    return (
      <main className="mx-auto max-w-2xl p-8">
        <Notice
          tone="bad"
          title={tr('The interface ran into an error')}
          actions={<Button onClick={() => window.location.reload()}>{tr('Reload page')}</Button>}
        >
          {tr('Any running batch continues in the app. Details: {0}', say(this.state.message))}
        </Notice>
      </main>
    );
  }
}
