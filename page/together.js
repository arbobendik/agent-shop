// What goes to the service in one request, besides a single message of any size.
const MOST_TOGETHER = 1 << 18;

// What a frame says while a request of it is under way goes together in the next one, in its order: to another machine each request takes
// its time, and a chat that opens says two dozen things. send(messages) answers a promise; what is given to the function that comes back
// is heard by heard(messages, answer) afterwards.
export function sendTogether(send, heard) {
  const waiting = [];
  let isSending = false;
  function next() {
    let size = 0;
    const end = waiting.findIndex(({ data }, index) => (size += JSON.stringify(data).length) > MOST_TOGETHER && index > 0);
    return waiting.splice(0, end < 0 ? waiting.length : end);
  }
  return async (message) => {
    waiting.push(message);
    if (isSending) return;
    isSending = true;
    while (waiting.length) {
      const those = next();
      heard(those, await send(those.map(({ data }) => data)));
    }
    isSending = false;
  };
}
