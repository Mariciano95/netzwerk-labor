export interface QueueItem {
  timeMs: number;
  seq: number;
}

/**
 * Deterministic binary min-heap ordered strictly by (timeMs, seq).
 */
export class EventQueue<T extends QueueItem> {
  private heap: T[] = [];

  get size(): number {
    return this.heap.length;
  }

  peek(): T | undefined {
    return this.heap[0];
  }

  clear(): void {
    this.heap.length = 0;
  }

  toArray(): T[] {
    return this.heap.slice();
  }

  loadArray(items: T[]): void {
    this.heap = items.slice();
    for (let i = (this.heap.length >> 1) - 1; i >= 0; i--) {
      this.siftDown(i);
    }
  }

  push(item: T): void {
    this.heap.push(item);
    this.siftUp(this.heap.length - 1);
  }

  pop(): T | undefined {
    const len = this.heap.length;
    if (len === 0) return undefined;
    const top = this.heap[0];
    const last = this.heap.pop()!;
    if (len > 1) {
      this.heap[0] = last;
      this.siftDown(0);
    }
    return top;
  }

  private less(a: T, b: T): boolean {
    if (a.timeMs !== b.timeMs) return a.timeMs < b.timeMs;
    return a.seq < b.seq;
  }

  private siftUp(index: number): void {
    let i = index;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!this.less(this.heap[i], this.heap[parent])) break;
      const tmp = this.heap[i];
      this.heap[i] = this.heap[parent];
      this.heap[parent] = tmp;
      i = parent;
    }
  }

  private siftDown(index: number): void {
    const len = this.heap.length;
    let i = index;
    while (true) {
      const left = (i << 1) + 1;
      const right = left + 1;
      let smallest = i;
      if (left < len && this.less(this.heap[left], this.heap[smallest])) {
        smallest = left;
      }
      if (right < len && this.less(this.heap[right], this.heap[smallest])) {
        smallest = right;
      }
      if (smallest === i) break;
      const tmp = this.heap[i];
      this.heap[i] = this.heap[smallest];
      this.heap[smallest] = tmp;
      i = smallest;
    }
  }
}
