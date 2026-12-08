jest.mock('../cdb', () => ({ __esModule: true, default: {} }));

import { hash } from 'bcrypt';

import { AccountDeletionService } from './account.service';

async function fixture() {
  const order: string[] = [];
  const account = {
    passwordHashOf: jest.fn(async () => hash('correct horse', 4)),
    companionsOf: jest.fn(async () => ['c-akiko', 'c-blue']),
    deleteUser: jest.fn(async () => {
      order.push('delete user');
      return true;
    }),
  };
  const resets = {
    reset: jest.fn(async (_u: string, companionId: string) => {
      order.push(`reset ${companionId}`);
    }),
  };
  const memory = {
    forgetUser: jest.fn(async () => {
      order.push('forget user');
    }),
  };
  const gateway = {
    sendToUser: jest.fn(() => {
      order.push('told tabs');
    }),
  };
  const auth = {
    forget: jest.fn(() => {
      order.push('forget session');
    }),
  };
  const service = new AccountDeletionService(
    account as never,
    resets as never,
    memory as never,
    gateway as never,
    auth as never,
  );
  return { service, order, account, resets, memory, gateway, auth };
}

describe('deleting an account', () => {
  it('resets every pair, forgets the user, deletes the row, then tells the tabs', async () => {
    const f = await fixture();
    await f.service.delete('u1', 'correct horse');
    expect(f.order).toEqual([
      'reset c-akiko',
      'reset c-blue',
      'forget user',
      'delete user',
      'forget session',
      'told tabs',
    ]);
    expect(f.resets.reset).toHaveBeenCalledWith('u1', 'c-akiko');
    expect(f.gateway.sendToUser).toHaveBeenCalledWith(
      'u1',
      'account:deleted',
      {},
    );
  });

  it('does nothing at all on the wrong password, or none', async () => {
    const f = await fixture();
    await expect(f.service.delete('u1', 'battery staple')).rejects.toThrow(
      'Wrong password',
    );
    await expect(f.service.delete('u1', '')).rejects.toThrow('Wrong password');
    expect(f.order).toEqual([]);
    expect(f.account.companionsOf).not.toHaveBeenCalled();
  });

  it('stops at a pair that will not reset, with the row still there', async () => {
    const f = await fixture();
    f.resets.reset.mockImplementationOnce(async () => {
      throw new Error('chroma down');
    });
    await expect(f.service.delete('u1', 'correct horse')).rejects.toThrow(
      'chroma down',
    );
    expect(f.memory.forgetUser).not.toHaveBeenCalled();
    expect(f.account.deleteUser).not.toHaveBeenCalled();
    expect(f.auth.forget).not.toHaveBeenCalled();
    expect(f.gateway.sendToUser).not.toHaveBeenCalled();
  });

  it('keeps the row when what she knows of them cannot be forgotten', async () => {
    const f = await fixture();
    f.memory.forgetUser.mockRejectedValueOnce(new Error('chroma down'));
    await expect(f.service.delete('u1', 'correct horse')).rejects.toThrow(
      'chroma down',
    );
    expect(f.account.deleteUser).not.toHaveBeenCalled();
  });

  it('deletes an account that never talked to anybody', async () => {
    const f = await fixture();
    f.account.companionsOf.mockResolvedValueOnce([]);
    await f.service.delete('u1', 'correct horse');
    expect(f.order).toEqual([
      'forget user',
      'delete user',
      'forget session',
      'told tabs',
    ]);
  });
});
