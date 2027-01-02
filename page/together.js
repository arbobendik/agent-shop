// What goes to the service in one request, besides a single message of any size.
const MOST_TOGETHER = 1 << 18;

// What a frame says while a request of it is under way goes together in the next one, in its order: to another machine each request takes
// its time, and a chat that opens says two dozen things. send(messages) answers a promise; what is given to the function that comes back
// is heard by heard(messages, answer) afterwards.
export function sendTogether(send, heard) {
  const waiting = [];
  let isSending = false;
  let isAlone = false;
  function next() {
    if (isAlone) return waiting.splice(0, 1);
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
      const answer = await send(those.map(({ data }) => data));
      // An older agent-shop on another machine takes only one at a time, and of several nothing. Without an answer nobody knows what it took.
      isAlone ||= those.length > 1 && Boolean(answer.isRefused && !answer.isCut && !answer.maybe);
      if (isAlone && those.length > 1) waiting.unshift(...those);
      else heard(those, answer);
    }
    isSending = false;
  };
}
