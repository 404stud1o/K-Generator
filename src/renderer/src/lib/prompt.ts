import { create } from 'zustand';

// In-app replacement for window.confirm and the native message box, styled like the rest of the app.

export type PromptButton = { id: string; label: string; kind?: 'primary' | 'danger' | 'ghost' };

export type PromptRequest = {
  title: string;
  message?: string;
  buttons: PromptButton[];
  /** returned when the user presses Esc or closes the prompt */
  cancelId: string;
  /** the button that has focus when the prompt opens */
  focusId?: string;
  resolve: (id: string) => void;
};

export const usePrompt = create<{ req: PromptRequest | null }>(() => ({ req: null }));

export function ask(options: Omit<PromptRequest, 'resolve'>): Promise<string> {
  return new Promise((resolve) => {
    // a newer prompt replaces an older one, which counts as cancelled
    const prev = usePrompt.getState().req;
    prev?.resolve(prev.cancelId);
    usePrompt.setState({
      req: {
        ...options,
        resolve: (id) => {
          usePrompt.setState({ req: null });
          resolve(id);
        }
      }
    });
  });
}
