/**
 * Voice-activation state machine.
 *
 * Kept pure and shared so the same transitions drive the UI, the microphone
 * lifecycle and the tests. Illegal transitions are ignored rather than forced,
 * which is what stops overlapping speech and hidden listening.
 */
export type ActivationState =
  | 'disabled'
  | 'idle'
  | 'wake'
  | 'listening'
  | 'processing'
  | 'executing'
  | 'speaking'
  | 'interrupted'
  | 'error';

export type ActivationEvent =
  | { type: 'enable' }
  | { type: 'disable' }
  | { type: 'mute' }
  | { type: 'wake' }
  | { type: 'listen' }
  | { type: 'transcript' }
  | { type: 'tool' }
  | { type: 'reply' }
  | { type: 'speak-end' }
  | { type: 'interrupt' }
  | { type: 'done' }
  | { type: 'idle' }
  | { type: 'error'; message?: string }
  | { type: 'recover' };

export const ACTIVATION_LABELS: Record<ActivationState, string> = {
  disabled: 'Listening off',
  idle: 'Idle',
  wake: 'Wake word detected',
  listening: 'Listening',
  processing: 'Processing',
  executing: 'Executing',
  speaking: 'Speaking',
  interrupted: 'Interrupted',
  error: 'Error',
};

export function isActiveListening(state: ActivationState): boolean {
  return state === 'listening' || state === 'wake';
}

/**
 * Reduce one event. `micEnabled` is the user's master microphone switch; when
 * it is false every state collapses to `disabled` so no audio is captured.
 */
export function reduceActivation(state: ActivationState, event: ActivationEvent, micEnabled: boolean): ActivationState {
  if (!micEnabled) return 'disabled';
  if (state === 'disabled' && event.type !== 'enable') return 'disabled';

  switch (event.type) {
    case 'enable':
      return state === 'disabled' ? 'idle' : state;
    case 'disable':
    case 'mute':
      return 'disabled';
    case 'wake':
      return state === 'idle' || state === 'interrupted' ? 'wake' : state;
    case 'listen':
      // Never open the microphone on top of playback: interrupt first.
      return state === 'speaking'
        ? state
        : state === 'wake' || state === 'idle' || state === 'interrupted'
          ? 'listening'
          : state;
    case 'transcript':
      return state === 'listening' ? 'processing' : state;
    case 'tool':
      return state === 'processing' ? 'executing' : state;
    case 'reply':
      return state === 'processing' || state === 'executing' ? 'speaking' : state;
    case 'speak-end':
      return state === 'speaking' ? 'idle' : state;
    case 'interrupt':
      return state === 'speaking' || state === 'processing' || state === 'executing' ? 'interrupted' : state;
    case 'done':
      return state === 'interrupted' ? 'idle' : state;
    case 'idle':
      return 'idle';
    case 'error':
      return 'error';
    case 'recover':
      return state === 'error' ? 'idle' : state;
    default:
      return state;
  }
}

/** Whether the microphone must be released in this state. */
export function shouldReleaseMicrophone(state: ActivationState): boolean {
  return state === 'disabled' || state === 'error';
}

/** Short status line for the header indicator. */
export function describeActivation(state: ActivationState, opts: { wakeEnabled: boolean }): string {
  if (state === 'disabled') return opts.wakeEnabled ? 'mic muted' : 'voice start';
  if (state === 'idle') return opts.wakeEnabled ? 'wake word armed' : 'push to talk';
  return ACTIVATION_LABELS[state].toLowerCase();
}
