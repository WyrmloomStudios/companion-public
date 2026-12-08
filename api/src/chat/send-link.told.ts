export function sendingIt(title: string, host: string, plays: boolean): string {
  return (
    `You are sending them "${title}" (${host})` +
    (plays ? ', and it plays right there in the chat. ' : '. ') +
    'It goes out with the next message you send, as an attachment -- so ' +
    'say what you would say handing somebody a link, not the address and ' +
    'not what it is called or a description of it. It is just something ' +
    'you wanted them to have.'
  );
}

export const NOTHING_WORTH_SENDING =
  'You looked and nothing was worth sending. Let it go, or say so if it ' +
  'comes up naturally -- do not pretend to have found something, do not ' +
  'mention searching, and do not look again this message.';

export const LOOKED_ALREADY =
  'You already looked this message and nothing was worth sending. Leave ' +
  'it -- write without a link, and do not mention looking.';

export const ALREADY_SENDING_ONE =
  'You are already sending them something with this message. One is ' +
  'enough -- do not mention looking for another.';

export const SAY_WHAT_YOU_ARE_AFTER =
  'Nothing was looked for. If you still want to send them something, say ' +
  'what you are after in a few plain words.';

export const CANNOT_SEND_A_LINK =
  'You cannot send them a link right now. Say what you were going to say ' +
  'without one, and do not mention trying.';
