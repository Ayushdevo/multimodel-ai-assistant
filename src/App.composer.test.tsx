import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import App from './App';

const mocks = vi.hoisted(() => ({ generate: vi.fn() }));
vi.mock('./lib/gemini', () => ({
  getGeminiClient: () => ({ getGenerativeModel: () => ({ generateContent: mocks.generate }) }),
}));
vi.mock('./components/Message', () => ({
  Message: ({ message }: { message: { content: string } }) => <p>{message.content}</p>,
}));

afterEach(cleanup);

it('starts a new chat with no unsent text or image from the previous composer', async () => {
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = vi.fn(() => 'blob:unsent-preview');
    static revokeObjectURL = vi.fn();
  });
  try {
    Element.prototype.scrollIntoView = vi.fn();
    mocks.generate.mockResolvedValue({ response: { text: () => 'Initial response' } });
    const { container } = render(<App />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), { target: { value: 'Initial question' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    await screen.findByText('Initial response');

    fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), { target: { value: 'Unsent old draft' } });
    fireEvent.change(container.querySelector('input[type="file"]')!, {
      target: { files: [new File(['x'], 'old.png', { type: 'image/png' })] },
    });
    expect(screen.getByAltText('Preview')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
    expect((screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement).value).toBe('');
    expect(screen.queryByAltText('Preview')).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:unsent-preview');
    expect((screen.getByRole('button', { name: 'Send message' }) as HTMLButtonElement).disabled).toBe(true);
    expect(mocks.generate).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
  }
});
