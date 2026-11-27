/**
 * Deterministic binary min-heap ordered strictly by (timeMs, seq).
 */
export class EventQueue {
    heap = [];
    get size() {
        return this.heap.length;
    }
    peek() {
        return this.heap[0];
    }
    clear() {
        this.heap.length = 0;
    }
    toArray() {
        return this.heap.slice();
    }
    loadArray(items) {
        this.heap = items.slice();
        for (let i = (this.heap.length >> 1) - 1; i >= 0; i--) {
            this.siftDown(i);
        }
    }
    push(item) {
        this.heap.push(item);
        this.siftUp(this.heap.length - 1);
    }
    pop() {
        const len = this.heap.length;
        if (len === 0)
            return undefined;
        const top = this.heap[0];
        const last = this.heap.pop();
        if (len > 1) {
            this.heap[0] = last;
            this.siftDown(0);
        }
        return top;
    }
    less(a, b) {
        if (a.timeMs !== b.timeMs)
            return a.timeMs < b.timeMs;
        return a.seq < b.seq;
    }
    siftUp(index) {
        let i = index;
        while (i > 0) {
            const parent = (i - 1) >> 1;
            if (!this.less(this.heap[i], this.heap[parent]))
                break;
            const tmp = this.heap[i];
            this.heap[i] = this.heap[parent];
            this.heap[parent] = tmp;
            i = parent;
        }
    }
    siftDown(index) {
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
            if (smallest === i)
                break;
            const tmp = this.heap[i];
            this.heap[i] = this.heap[smallest];
            this.heap[smallest] = tmp;
            i = smallest;
        }
    }
}
