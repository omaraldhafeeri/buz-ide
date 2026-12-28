import React from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

interface PluginErrorBoundaryProps {
  slotName: string;
  extensionId?: string;
  onError?: (error: Error, slotName: string, extensionId?: string) => void;
  children: React.ReactNode;
}

interface PluginErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

/**
 * Isolates plugin UI slots so a rendering failure in any declarative extension
 * never white-screens or destabilizes the main Buz IDE shell.
 */
export class PluginErrorBoundary extends React.Component<
  PluginErrorBoundaryProps,
  PluginErrorBoundaryState
> {
  constructor(props: PluginErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: "" };
  }

  static getDerivedStateFromError(error: unknown): PluginErrorBoundaryState {
    const message =
      error instanceof Error ? error.message : String(error ?? "Unknown plugin error");
    return { hasError: true, errorMessage: message };
  }

  componentDidCatch(error: Error): void {
    this.props.onError?.(error, this.props.slotName, this.props.extensionId);
  }

  private handleReset = () => {
    this.setState({ hasError: false, errorMessage: "" });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          data-testid="plugin-error-boundary-fallback"
          data-slot={this.props.slotName}
          title={`Plugin slot "${this.props.slotName}" isolated after error: ${this.state.errorMessage}`}
          className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-400"
        >
          <AlertTriangle className="h-3 w-3 shrink-0" />
          <span>Plugin isolated</span>
          <button
            type="button"
            onClick={this.handleReset}
            aria-label="Retry plugin slot"
            className="ml-0.5 inline-flex items-center rounded p-0.5 hover:bg-amber-500/20"
          >
            <RotateCcw className="h-2.5 w-2.5" />
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
