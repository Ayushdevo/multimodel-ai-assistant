import { useState, useEffect, useRef } from 'react';
import { Sparkles } from 'lucide-react';
import { Message } from './components/Message';
import type { MessageProps } from './components/Message';
import { InputArea } from './components/InputArea';
import { getGeminiClient, fileToGenerativePart } from './lib/gemini';
import type { Part, Content } from '@google/generative-ai';
import { validateImage } from './lib/attachments';
import './App.css';

const REQUEST_DEADLINE_MS = 45_000;

function App() {
  const [messages, setMessages] = useState<MessageProps[]>([]);
  const [conversationId, setConversationId] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const conversation = useRef<Content[]>([]);
  const activeRequest = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const imageUrls = useRef(new Set<string>());
  useEffect(() => {
    mounted.current = true;
    const urls = imageUrls.current;
    return () => {
      mounted.current = false;
      activeRequest.current?.abort();
      activeRequest.current = null;
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);
  const clearConversation = () => {
    if (activeRequest.current) return;
    conversation.current = [];
    for (const url of imageUrls.current) URL.revokeObjectURL(url);
    imageUrls.current.clear();
    setMessages([]);
    setConversationId(previous => previous + 1);
  };

  const messagesEndRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = () => {
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    messagesEndRef.current?.scrollIntoView({ behavior: reducedMotion ? 'instant' : 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages, isLoading]);

  const handleSendMessage = async (text: string, imageFile: File | null) => {
    if (activeRequest.current || (!text.trim() && !imageFile) || !mounted.current) return;
    const controller = new AbortController();
    activeRequest.current = controller;
    let timeout: ReturnType<typeof window.setTimeout> | undefined;
    const isCurrent = () => mounted.current && activeRequest.current === controller;
    setIsLoading(true);
    try {
      let imageUrl: string | undefined;
      if (imageFile) {
        validateImage(imageFile);
        imageUrl = URL.createObjectURL(imageFile);
        imageUrls.current.add(imageUrl);
      }
      const userMessage: MessageProps = {
        id: crypto.randomUUID(), role: 'user', content: text, imageUrl,
      };
      setMessages((prev) => [...prev, userMessage]);
      const ai = getGeminiClient();
      const model = ai.getGenerativeModel({ 
        model: 'gemini-flash-latest',
        systemInstruction: "You are a helpful AI assistant. You were created by Ayush. If anyone asks who created you, who made you, or who programmed you, you must tell them that Ayush made you."
      });
      
      const contents: Part[] = [];
      if (text.trim()) {
        contents.push({ text });
      }
      
      if (imageFile) {
        const imagePart = await fileToGenerativePart(imageFile);
        if (!isCurrent()) return;
        contents.push(imagePart);
      }

      // If only image is uploaded, add a default prompt
      if (contents.length === 1 && imageFile) {
        contents.unshift({ text: "Please describe this image." });
      }

      const turn: Content = { role: 'user', parts: contents };
      timeout = window.setTimeout(() => controller.abort('timeout'), REQUEST_DEADLINE_MS);
      const result = await model.generateContent(
        { contents: [...conversation.current, turn] }, { signal: controller.signal },
      );
      controller.signal.throwIfAborted();
      const responseText = result.response.text().trim();
      if (!responseText) throw new Error('The model returned no text.');
      if (!isCurrent()) return;
      conversation.current = [...conversation.current, turn,
        { role: 'model', parts: [{ text: responseText }] }].slice(-20);

      const modelMessage: MessageProps = {
        id: crypto.randomUUID(),
        role: 'model',
        content: responseText || 'I could not generate a response.',
      };

      setMessages((prev) => [...prev, modelMessage]);
    } catch {
      if (isCurrent()) {
        const errorMessage: MessageProps = {
          id: crypto.randomUUID(), role: 'model',
          content: controller.signal.reason === 'timeout'
            ? '**Error:** The request timed out. Try sending your message again.'
            : '**Error:** Request failed. Check your API key, connection and image, then try again.',
        };
        setMessages((prev) => [...prev, errorMessage]);
      }
    } finally {
      window.clearTimeout(timeout);
      if (isCurrent()) {
        activeRequest.current = null;
        setIsLoading(false);
      }
    }
  };

  return (
    <div className="app-container">
      <header className="header">
        <h1><Sparkles className="logo-icon" size={24} /> Multimodal AI Assistant</h1>
        {messages.length > 0 && <button type="button" className="clear-chat" onClick={clearConversation}
          disabled={isLoading}>New chat</button>}
      </header>

      <main className="main-content">
        <div className="chat-container" role="log" aria-label="Conversation">
          {messages.length === 0 ? (
            <div className="empty-state">
              <Sparkles size={48} />
              <h2>How can I help you today?</h2>
              <p>Ask a coding question or upload an image to get started.</p>
            </div>
          ) : (
            messages.map((msg) => <Message key={msg.id} message={msg} />)
          )}
          {isLoading && (
            <div className="message-wrapper model">
              <div className="message-avatar"><Sparkles size={20} /></div>
              <div className="message-content glass thinking-status" role="status">
                Thinking...
              </div>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        <div className="input-container-wrapper">
          <InputArea key={conversationId} onSendMessage={handleSendMessage} disabled={isLoading} />
        </div>
      </main>
    </div>
  );
}

export default App;
