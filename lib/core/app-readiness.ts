export enum AppReadinessState {
  BOOTING = 'BOOTING',
  AUTH_INITIALIZING = 'AUTH_INITIALIZING',
  AUTH_READY = 'AUTH_READY',
  BACKEND_READY = 'BACKEND_READY',
  READY = 'READY',
  ERROR = 'ERROR',
}

export interface ReadinessCheckpoint {
  auth: boolean;
  backend: boolean;
  environment: boolean;
}

type ReadinessListener = (
  state: AppReadinessState,
  checkpoint: ReadinessCheckpoint,
) => void;

class AppReadinessManager {
  private currentState: AppReadinessState = AppReadinessState.BOOTING;
  private checkpoint: ReadinessCheckpoint = {
    auth: false,
    backend: false,
    environment: false,
  };
  private listeners = new Set<ReadinessListener>();

  constructor() {
    if (typeof window !== 'undefined') {
      this.checkEnvironment();
    }
  }

  getState(): AppReadinessState {
    return this.currentState;
  }

  isReady(): boolean {
    return this.currentState === AppReadinessState.READY;
  }

  isAuthReady(): boolean {
    return (
      this.checkpoint.auth &&
      (this.currentState === AppReadinessState.AUTH_READY ||
        this.currentState === AppReadinessState.BACKEND_READY ||
        this.currentState === AppReadinessState.READY)
    );
  }

  setAuthInitialized(): void {
    // Don't set auth ready until we validate with backend
  }

  setAuthValidated(): void {
    if (!this.checkpoint.auth) {
      this.checkpoint.auth = true;
      this.updateState();
    }
  }

  setBackendReady(): void {
    if (!this.checkpoint.backend) {
      this.checkpoint.backend = true;
      this.updateState();
    }
  }

  setEnvironmentReady(): void {
    if (!this.checkpoint.environment) {
      this.checkpoint.environment = true;
      this.updateState();
    }
  }

  resetAuth(): void {
    this.checkpoint.auth = false;
    this.updateState();
  }

  resetBackend(): void {
    this.checkpoint.backend = false;
    this.updateState();
  }

  addListener(listener: ReadinessListener): () => void {
    this.listeners.add(listener);

    listener(this.currentState, { ...this.checkpoint });

    return () => this.listeners.delete(listener);
  }

  private updateState(): void {
    const prev = this.currentState;

    if (!this.checkpoint.environment) {
      this.currentState = AppReadinessState.BOOTING;
    } else if (!this.checkpoint.auth) {
      this.currentState = AppReadinessState.AUTH_INITIALIZING;
    } else if (!this.checkpoint.backend) {
      this.currentState = AppReadinessState.AUTH_READY;
    } else {
      this.currentState = AppReadinessState.READY;
    }

    if (prev !== this.currentState) {
      this.notifyListeners();
    }
  }

  private checkEnvironment(): void {
    try {
      const hasWindow = typeof window !== 'undefined';
      const hasFetch = typeof fetch !== 'undefined';
      const hasConsole = typeof console !== 'undefined';

      if (hasWindow && hasFetch && hasConsole) {
        this.setEnvironmentReady();
      }
    } catch (error) {
      // Environment check failed - app cannot start properly
    }
  }

  private notifyListeners(): void {
    this.listeners.forEach((listener) => {
      try {
        listener(this.currentState, { ...this.checkpoint });
      } catch (error) {
        // Listener error - continue with other listeners
      }
    });
  }
}

export const appReadiness = new AppReadinessManager();
