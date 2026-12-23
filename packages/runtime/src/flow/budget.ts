// Host policy. A clock interval has no implication for a wall-clock deadline.
export const MAX_FLOWS = 256;
export const MAX_CREDITS = 1024;
const MAX_PENDING_BYTES = 256 * 1024 * 1024;
const MAX_SIGNALS = 4096;
const MAX_SIGNAL_BYTES = 256 * 1024 * 1024;

/** Only control traffic uses a time budget. Pull throughput is credit-driven. */
class SignalBudget {
  private start = 0;
  private count = 0;
  private bytes = 0;

  take(bytes: number): boolean {
    const now = Date.now();
    if (now < this.start || now - this.start >= 1000) {
      this.start = now;
      this.count = this.bytes = 0;
    }
    if (this.count === MAX_SIGNALS || bytes > MAX_SIGNAL_BYTES - this.bytes) return false;
    this.count++;
    this.bytes += bytes;
    return true;
  }
}

/** Shared by one registration's processors, including each distinct backing store in a request. */
export class FlowBudget {
  readonly incoming = new SignalBudget();
  readonly outgoing = new SignalBudget();
  private used = 0;

  reserve(bytes: number): boolean {
    if (bytes > MAX_PENDING_BYTES - this.used) return false;
    this.used += bytes;
    return true;
  }

  release(bytes: number): void {
    this.used -= bytes;
  }
}
