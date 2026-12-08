import { TelegramUpdate } from './telegram.api';
import { readUpdate } from './telegram.update';

function update(
  over: Partial<TelegramUpdate['message']> & { text?: string },
): TelegramUpdate {
  return {
    update_id: 1,
    message: {
      message_id: 1,
      date: 0,
      chat: { id: 42, type: 'private' },
      from: { id: 7, is_bot: false },
      ...over,
    },
  };
}

describe('reading an update from Telegram', () => {
  it('reads the commands, with the code forgiven its case', () => {
    expect(readUpdate(update({ text: '/start abcd-efgh' }))).toEqual({
      kind: 'start',
      chatId: 42,
      code: 'ABCDEFGH',
    });
    expect(readUpdate(update({ text: '/start' }))).toEqual({
      kind: 'start',
      chatId: 42,
      code: null,
    });

    expect(
      readUpdate(update({ text: '/start@brielle_bot ABCD-EFGH' })),
    ).toEqual({
      kind: 'start',
      chatId: 42,
      code: 'ABCDEFGH',
    });

    expect(readUpdate(update({ text: '/talk Andrea' }))).toEqual({
      kind: 'help',
      chatId: 42,
    });
    expect(readUpdate(update({ text: '/unlink' }))).toEqual({
      kind: 'unlink',
      chatId: 42,
    });
    expect(readUpdate(update({ text: '/stop' }))).toEqual({
      kind: 'unlink',
      chatId: 42,
    });
    expect(readUpdate(update({ text: '/whatever' }))).toEqual({
      kind: 'help',
      chatId: 42,
    });
  });

  it('reads words and pictures for the companion', () => {
    expect(readUpdate(update({ text: '  hey you  ' }))).toEqual({
      kind: 'text',
      chatId: 42,
      text: 'hey you',
    });
    expect(
      readUpdate(
        update({
          photo: [
            { file_id: 'small', file_unique_id: 's', width: 90, height: 90 },
            { file_id: 'big', file_unique_id: 'b', width: 1280, height: 960 },
          ],
          caption: 'my desk',
        }),
      ),
    ).toEqual({ kind: 'photo', chatId: 42, fileId: 'big', caption: 'my desk' });
  });

  it('ignores groups, bots, empty messages and updates with no message', () => {
    expect(
      readUpdate(update({ text: 'hi', chat: { id: -1, type: 'group' } })),
    ).toBeNull();
    expect(
      readUpdate(update({ text: 'hi', from: { id: 9, is_bot: true } })),
    ).toBeNull();
    expect(readUpdate(update({ text: '   ' }))).toBeNull();
    expect(readUpdate({ update_id: 2 })).toBeNull();
  });
});
