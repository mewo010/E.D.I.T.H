/**
 * In-app bus between the always-on activation layer and the chat surface.
 *
 * The activation layer owns the microphone and wake word; the Chat page owns
 * the conversation. Neither imports the other. If Chat is not mounted when a
 * command arrives, the command is parked and replayed when it mounts (after
 * navigating to /chat), so a wake phrase works from any screen.
 */
import type { ActivationState } from '@shared/voice-state';

export type VoiceCommand =
  | { type: 'wake' }
  | { type: 'ptt-start' }
  | { type: 'ptt-end' }
  | { type: 'mute' }
  | { type: 'unmute' };

type CommandHandler = (command: VoiceCommand) => boolean;
type PhaseListener = (phase: ActivationState) => void;

const handlers = new Set<CommandHandler>();
const phaseListeners = new Set<PhaseListener>();
let pending: VoiceCommand | null = null;

export function registerVoiceCommandHandler(handler: CommandHandler): () => void {
  handlers.add(handler);
  if (pending) {
    const command = pending;
    pending = null;
    if (!handler(command)) pending = command;
  }
  return () => {
    handlers.delete(handler);
  };
}

export function emitVoiceCommand(command: VoiceCommand): boolean {
  for (const handler of handlers) {
    try {
      if (handler(command)) return true;
    } catch {
      /* a failing handler must not stop the others */
    }
  }
  pending = command;
  return false;
}

export function takePendingVoiceCommand(): VoiceCommand | null {
  const command = pending;
  pending = null;
  return command;
}

export function reportVoicePhase(phase: ActivationState): void {
  for (const listener of phaseListeners) listener(phase);
}

export function onVoicePhase(listener: PhaseListener): () => void {
  phaseListeners.add(listener);
  return () => {
    phaseListeners.delete(listener);
  };
}
