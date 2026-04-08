import { EventEmitter } from 'events'
import type { ActiveAppSignal, ClipboardSignal, UserSnapshot } from './types.js'

type EventMap = {
  'signal:activeApp': [ActiveAppSignal]
  'signal:clipboard': [ClipboardSignal]
  'snapshot': [UserSnapshot]
}

class TypedEventBus {
  private emitter = new EventEmitter()

  on<K extends keyof EventMap>(event: K, fn: (...args: EventMap[K]) => void): void {
    this.emitter.on(event, fn as (...args: unknown[]) => void)
  }

  off<K extends keyof EventMap>(event: K, fn: (...args: EventMap[K]) => void): void {
    this.emitter.off(event, fn as (...args: unknown[]) => void)
  }

  emit<K extends keyof EventMap>(event: K, ...args: EventMap[K]): void {
    this.emitter.emit(event, ...args)
  }
}

export const inspectorBus = new TypedEventBus()
