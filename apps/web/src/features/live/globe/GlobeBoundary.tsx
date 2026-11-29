import { Component, type ReactNode } from "react";

/**
 * Error boundary around the code-split globe: a Cesium/WebGL failure (no WebGL, chunk load error, exception in the
 * viewer effect) renders `fallback` (the list view + notice) instead of unmounting the whole app.
 */
export class GlobeBoundary extends Component<
  { fallback: (reset: () => void, reason: string) => ReactNode; children: ReactNode },
  { error: string | null }
> {
  override state = { error: null as string | null };

  static getDerivedStateFromError(e: unknown) {
    return { error: e instanceof Error ? e.message : String(e) };
  }

  override componentDidCatch(e: unknown) {
    console.error("globe failed", e);
  }

  reset = () => this.setState({ error: null });

  override render() {
    return this.state.error ? this.props.fallback(this.reset, this.state.error) : this.props.children;
  }
}
