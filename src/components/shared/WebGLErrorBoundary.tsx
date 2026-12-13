import { Component, type ReactNode } from "react";

interface Props {
  children: ReactNode;
  fallback: ReactNode;
}

interface State {
  hasError: boolean;
}

/**
 * Catches runtime WebGL/Three.js errors (e.g. missing GPU extensions on
 * low-end devices or software renderers) that would otherwise crash the
 * render tree and leave the Suspense fallback spinning forever. Falls
 * back to a static, accessible alternative instead.
 */
export class WebGLErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: unknown) {
    // eslint-disable-next-line no-console
    console.warn("CLINOVA Journey Atlas: WebGL render error, falling back to static view.", error);
  }

  render() {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}
