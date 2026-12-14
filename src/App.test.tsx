import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
const mocks = vi.hoisted(() => ({ generate: vi.fn(), read: vi.fn() }));
vi.mock('./lib/gemini', () => ({
  getGeminiClient: () => ({ getGenerativeModel: () => ({ generateContent: mocks.generate }) }),
  fileToGenerativePart: mocks.read,
}));
vi.mock('./components/Message', () => ({ Message: ({ message }: { message: { content: string } }) => <p>{message.content}</p> }));
vi.mock('./components/InputArea', () => ({ InputArea: ({ onSendMessage }: { onSendMessage: (text: string, file: File | null) => void }) => <>
  <button onClick={() => { onSendMessage('hello', null); onSendMessage('duplicate', null); }}>Send twice</button>
  <button onClick={() => onSendMessage('image', new File(['x'], 'a.png', { type: 'image/png' }))}>Image</button>
  <button onClick={() => onSendMessage('followup', null)}>Follow up</button>
</> }));
import App from './App';
beforeEach(() => {
  mocks.generate.mockReset(); mocks.read.mockReset();
  Element.prototype.scrollIntoView = vi.fn();
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:chat') });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
  mocks.read.mockResolvedValue({ inlineData: { data: 'eA==', mimeType: 'image/png' } });
});
afterEach(cleanup);
it('admits only one request in the same event and unlocks after failure', async () => {
  let reject!: (error: Error) => void;
  mocks.generate.mockReturnValue(new Promise((_resolve, fail) => { reject = fail; }));
  render(<App />);
  fireEvent.click(screen.getByText('Send twice'));
  expect(mocks.generate).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('duplicate')).toBeNull();
  await act(async () => reject(new Error('secret detail')));
  expect(screen.getByText(/Request failed/).textContent).not.toContain('secret');
  mocks.generate.mockResolvedValue({ response: { text: () => 'response' } });
  fireEvent.click(screen.getByText('Follow up'));
  await screen.findByText('response');
  expect(mocks.generate).toHaveBeenCalledTimes(2);
});
it('releases message image URLs on unmount and ignores late completion', async () => {
  let resolve!: (result: unknown) => void;
  mocks.generate.mockReturnValue(new Promise((done) => { resolve = done; }));
  const { unmount } = render(<App />);
  fireEvent.click(screen.getByText('Image'));
  await act(async () => {});
  unmount();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:chat');
  await act(async () => resolve({ response: { text: () => 'late' } }));
});
it('skips the model call when an image read finishes after unmount', async () => {
  let finishRead!: (part: unknown) => void;
  mocks.read.mockReturnValue(new Promise((resolve) => { finishRead = resolve; }));
  const { unmount } = render(<App />);
  fireEvent.click(screen.getByText('Image'));
  unmount();
  await act(async () => finishRead({ inlineData: { data: 'eA==', mimeType: 'image/png' } }));
  expect(mocks.generate).not.toHaveBeenCalled();
});
it('passes successful turns to follow-ups and excludes failed turns', async () => {
  mocks.generate.mockResolvedValueOnce({ response: { text: () => 'first response' } })
    .mockRejectedValueOnce(new Error('network'))
    .mockResolvedValueOnce({ response: { text: () => 'third response' } });
  render(<App />);
  fireEvent.click(screen.getByText('Send twice'));
  await screen.findByText('first response');
  fireEvent.click(screen.getByText('Follow up'));
  await screen.findByText(/Request failed/);
  fireEvent.click(screen.getByText('Follow up'));
  await screen.findByText('third response');
  const contents = mocks.generate.mock.calls[2][0].contents;
  expect(contents.map((turn: { role: string }) => turn.role)).toEqual(['user', 'model', 'user']);
  expect(contents[1].parts).toEqual([{ text: 'first response' }]);
});
it('treats blank model output as a failed turn', async () => {
  mocks.generate.mockResolvedValueOnce({ response: { text: () => '  ' } })
    .mockResolvedValueOnce({ response: { text: () => 'ok' } });
  render(<App />);
  fireEvent.click(screen.getByText('Send twice'));
  await screen.findByText(/Request failed/);
  fireEvent.click(screen.getByText('Follow up'));
  await screen.findByText('ok');
  expect(mocks.generate.mock.calls[1][0].contents).toHaveLength(1);
});

it('exposes an accessible conversation log', () => {
  render(<App />);
  expect(screen.getByRole('log', {name: 'Conversation'})).toBeTruthy();
});

it('avoids animated conversation scrolling when requested by the user', () => {
  const matchMedia = vi.fn(() => ({matches: true}));
  vi.stubGlobal('matchMedia', matchMedia);
  try {
    render(<App />);
    expect(matchMedia).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)');
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({behavior: 'instant'});
  } finally {
    vi.unstubAllGlobals();
  }
});

it('starts a fresh context and releases attachments when starting a new chat', async () => {
  mocks.generate.mockResolvedValueOnce({response: {text: () => 'image response'}})
    .mockResolvedValueOnce({response: {text: () => 'fresh response'}});
  render(<App />);
  fireEvent.click(screen.getByText('Image'));
  await screen.findByText('image response');
  fireEvent.click(screen.getByRole('button', {name: 'New chat'}));
  expect(screen.queryByText('image response')).toBeNull();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:chat');
  fireEvent.click(screen.getByText('Follow up'));
  await screen.findByText('fresh response');
  expect(mocks.generate.mock.calls[1][0].contents.map((turn: {role: string}) => turn.role)).toEqual(['user']);
});

it('times out a stalled request and allows the next message', async () => {
  vi.useFakeTimers();
  try {
    mocks.generate.mockImplementationOnce((_request, options) => new Promise((_resolve, reject) => {
      options?.signal.addEventListener('abort', () => reject(new Error('request aborted')));
    })).mockResolvedValueOnce({ response: { text: () => 'reply after timeout' } });

    render(<App />);
    fireEvent.click(screen.getByText('Send twice'));
    expect(screen.getByRole('status').textContent).toBe('Thinking...');
    await act(async () => vi.advanceTimersByTimeAsync(45_000));
    expect(screen.getByText(/The request timed out/)).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.click(screen.getByText('Follow up'));
    await act(async () => {});
    expect(screen.getByText('reply after timeout')).toBeTruthy();
    expect(mocks.generate).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

it('aborts the provider request on unmount', () => {
  mocks.generate.mockReturnValue(new Promise(() => {}));
  const { unmount } = render(<App />);
  fireEvent.click(screen.getByText('Send twice'));
  const options = mocks.generate.mock.calls[0][1];
  expect(options?.signal?.aborted).toBe(false);
  unmount();
  expect(options.signal.aborted).toBe(true);
});
