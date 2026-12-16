"use client";

import { Component, type ReactNode } from "react";

/**
 * Keeps one broken widget from taking down the page: if its children throw
 * while rendering, `fallback` is shown instead. Change `resetKey` to try again.
 */
export class ErrorBoundary extends Component<{ fallback: ReactNode; resetKey?: unknown; children: ReactNode; label?: string }, { failedFor: unknown; failed: boolean }> {
  state = { failed: false, failedFor: undefined as unknown };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  static getDerivedStateFromProps(props: { resetKey?: unknown }, state: { failed: boolean; failedFor: unknown }) {
    if (state.failed && state.failedFor !== undefined && props.resetKey !== state.failedFor) return { failed: false, failedFor: undefined };
    return null;
  }

  componentDidCatch(error: unknown) {
    this.setState({ failedFor: this.props.resetKey ?? null });
    console.error(`[${this.props.label ?? "widget"}] render failed`, error);
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
