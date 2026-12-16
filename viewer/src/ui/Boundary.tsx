import { Component, Fragment, type ReactNode } from "react";

interface Props {
  /** Shown in place of the children after they fail (given a way to try again). */
  fallback: (retry: () => void) => ReactNode;
  /** Tries again by itself this many times first (a download cut short usually works the second time). */
  retries?: number;
  /** Before each new try: forget whatever failed (a cached failed download would fail again at once). */
  onRetry?: () => void;
  children: ReactNode;
}

/** Keeps a failure inside its part of the page: a model or texture that did
 *  not arrive must not blank the whole catalog. */
export class Boundary extends Component<Props, { failed: boolean; attempt: number }> {
  state = { failed: false, attempt: 0 };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.warn("catalog: a part failed to load", error);
    if (this.state.attempt < (this.props.retries ?? 0)) setTimeout(this.retry, 1200);
  }
  retry = () => {
    this.props.onRetry?.();
    this.setState((s) => ({ failed: false, attempt: s.attempt + 1 }));
  };
  render() {
    if (this.state.failed) return this.state.attempt < (this.props.retries ?? 0) ? null : this.props.fallback(this.retry);
    // A keyed fragment, not an element: this also runs inside the 3D canvas, where a <div> is not allowed.
    return <Fragment key={this.state.attempt}>{this.props.children}</Fragment>;
  }
}
