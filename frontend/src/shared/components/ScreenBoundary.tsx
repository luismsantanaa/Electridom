import { Component, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <Alert variant="destructive" className="mx-auto max-w-xl">
        <AlertTitle>Esta pantalla falló</AlertTitle>
        <AlertDescription className="space-y-3">
          <p>Lo que ya guardaste está a salvo. Puedes intentarlo de nuevo o ir a otra pantalla.</p>
          <Button size="sm" variant="outline" onClick={() => this.setState({ failed: false })}>
            Intentar de nuevo
          </Button>
        </AlertDescription>
      </Alert>
    );
  }
}

/** Keeps the menu usable when a screen fails; going to another screen clears the notice. */
export default function ScreenBoundary({ children }: { children: ReactNode }) {
  return <Boundary key={useLocation().pathname}>{children}</Boundary>;
}
