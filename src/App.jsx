import { useState, useRef, useEffect } from 'react';
import { Send, Mic, Square, Image as ImageIcon, User, CheckCircle2, AlertCircle, Loader2, Trash2 } from 'lucide-react';

// Cambiá esta URL por la de tu Webhook de producción en n8n
const WEBHOOK_URL = import.meta.env.VITE_N8N_WEBHOOK_URL || 'https://vps-6269459-x.dattaweb.com/webhook/finanzas-app';

const WELCOME_MESSAGE = {
  id: 'welcome',
  role: 'bot',
  text: '¡Hola! Escribí un gasto o ingreso, mandá un audio o subí la foto de un ticket.'
};

const getStorageKey = (uid) => `finanzas_messages_${uid}`;

const loadMessages = (uid) => {
  if (!uid) return [WELCOME_MESSAGE];
  try {
    const saved = localStorage.getItem(getStorageKey(uid));
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // Si hubiera datos corruptos, vuelve al mensaje inicial
  }
  return [WELCOME_MESSAGE];
};

export default function App() {
  const [userId, setUserId] = useState(() => localStorage.getItem('finanzas_user') || '');
  const [tempUser, setTempUser] = useState('');
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [recording, setRecording] = useState(false);
  const [messages, setMessages] = useState(() => loadMessages(localStorage.getItem('finanzas_user') || ''));

  const mediaRecorderRef = useRef(null);
  const audioChunksRef = useRef([]);
  const fileInputRef = useRef(null);
  const bottomRef = useRef(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  useEffect(() => {
    if (!userId) return;
    try {
      localStorage.setItem(getStorageKey(userId), JSON.stringify(messages.slice(-100)));
    } catch {
      // Ignora error si el almacenamiento está lleno o bloqueado
    }
  }, [messages, userId]);

  const saveUser = (e) => {
    e.preventDefault();
    const clean = tempUser.trim().toLowerCase().replace(/\s+/g, '_');
    if (!clean) return;
    localStorage.setItem('finanzas_user', clean);
    setUserId(clean);
    setMessages(loadMessages(clean));
  };

  const clearHistory = () => {
    if (!userId) return;
    localStorage.removeItem(getStorageKey(userId));
    setMessages([WELCOME_MESSAGE]);
  };

  const sendToN8n = async (payload, userLabel) => {
    setMessages((prev) => [...prev, { id: Date.now().toString(), role: 'user', text: userLabel }]);
    setLoading(true);

    try {
      const res = await fetch(WEBHOOK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          ...payload
        })
      });

      if (!res.ok) throw new Error(`Error del servidor (${res.status})`);
      const data = await res.json();

      if (data.error) {
        setMessages((prev) => [...prev, { id: Date.now() + 'e', role: 'bot', error: true, text: data.error }]);
      } else if (data.requiere_aclaracion) {
        setMessages((prev) => [
          ...prev,
          {
            id: Date.now() + 'q',
            role: 'bot',
            clarification: true,
            text: data.pregunta_aclaracion || 'Necesito una aclaración antes de guardar:',
            options: [data.opcion_1, data.opcion_2].filter(Boolean),
            pendingMovement: data
          }
        ]);
      } else {
        setMessages((prev) => [
          ...prev,
          {
            id: Date.now() + 'ok',
            role: 'bot',
            movement: data,
            text: data.mensaje || 'Movimiento guardado correctamente.'
          }
        ]);
      }
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        { id: Date.now() + 'err', role: 'bot', error: true, text: `No se pudo conectar con n8n: ${err.message}` }
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleTextSubmit = (e) => {
    e.preventDefault();
    if (!input.trim() || loading) return;
    const text = input.trim();
    setInput('');
    sendToN8n({ type: 'text', text }, text);
  };

  const handleClarificationClick = (movement, chosenCategory) => {
    sendToN8n(
      {
        type: 'clarification',
        chosenCategory,
        movement
      },
      chosenCategory
    );
  };

  const toggleRecording = async () => {
    if (recording) {
      mediaRecorderRef.current?.stop();
      setRecording(false);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };

      recorder.onstop = async () => {
        const blob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
        stream.getTracks().forEach((t) => t.stop());

        const reader = new FileReader();
        reader.onloadend = () => {
          const base64 = reader.result.split(',')[1];
          sendToN8n({ type: 'audio', mimeType: 'audio/webm', base64 }, '🎤 Audio enviado');
        };
        reader.readAsDataURL(blob);
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch {
      alert('No se pudo acceder al micrófono. Verificá los permisos del navegador.');
    }
  };

  const handleImageUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onloadend = () => {
      const base64 = reader.result.split(',')[1];
      sendToN8n({ type: 'image', mimeType: file.type, base64 }, `📷 Imagen: ${file.name}`);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  // Pantalla de login simple por usuario
  if (!userId) {
    return (
      <div className="min-h-[100dvh] bg-slate-950 text-slate-100 flex items-center justify-center p-4">
        <form onSubmit={saveUser} className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-emerald-500/10 text-emerald-400 rounded-xl shrink-0">
              <User size={24} />
            </div>
            <div>
              <h1 className="text-lg font-semibold">Finanzas Bot</h1>
              <p className="text-xs text-slate-400">Ingresá tu usuario para empezar</p>
            </div>
          </div>
          <input
            type="text"
            value={tempUser}
            onChange={(e) => setTempUser(e.target.value)}
            placeholder="Ej: joni, jose..."
            className="w-full bg-slate-950 border border-slate-700 rounded-xl px-4 py-2.5 text-base sm:text-sm focus:outline-none focus:border-emerald-500"
            required
          />
          <button
            type="submit"
            className="w-full bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-medium py-2.5 rounded-xl text-sm transition cursor-pointer"
          >
            Entrar
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="h-[100dvh] w-full bg-slate-950 text-slate-100 flex flex-col max-w-xl mx-auto sm:border-x border-slate-900 overflow-hidden">
      {/* Header */}
      <header className="shrink-0 px-3 py-3 sm:p-4 border-b border-slate-800 flex items-center justify-between gap-2 bg-slate-900/80 backdrop-blur">
        <div className="min-w-0">
          <h1 className="font-semibold text-base truncate">Finanzas Bot</h1>
          <p className="text-xs text-emerald-400 truncate">Usuario: {userId}</p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={clearHistory}
            className="p-2 text-slate-400 hover:text-red-400 border border-slate-700 rounded-lg cursor-pointer transition"
            title="Limpiar historial"
          >
            <Trash2 size={15} />
          </button>
          <button
            type="button"
            onClick={() => {
              localStorage.removeItem('finanzas_user');
              setUserId('');
            }}
            className="text-xs text-slate-400 hover:text-slate-200 border border-slate-700 px-2.5 py-1.5 rounded-lg cursor-pointer whitespace-nowrap"
          >
            Cambiar usuario
          </button>
        </div>
      </header>

      {/* Chat */}
      <main className="flex-1 min-h-0 p-3 sm:p-4 space-y-3 sm:space-y-4 overflow-y-auto overflow-x-hidden">
        {messages.map((msg) => (
          <div key={msg.id} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div
              className={`max-w-[88%] sm:max-w-[85%] break-words rounded-2xl px-3.5 py-2.5 sm:px-4 sm:py-3 text-sm space-y-2 ${
                msg.role === 'user'
                  ? 'bg-emerald-600 text-white rounded-br-sm'
                  : msg.error
                  ? 'bg-red-950/60 border border-red-800 text-red-200 rounded-bl-sm'
                  : 'bg-slate-900 border border-slate-800 text-slate-100 rounded-bl-sm'
              }`}
            >
              {msg.error && (
                <div className="flex items-center gap-1.5 text-red-400 text-xs font-medium">
                  <AlertCircle size={14} className="shrink-0" /> Error
                </div>
              )}

              {msg.movement && !msg.clarification && (
                <div className="flex items-center gap-1.5 text-emerald-400 text-xs font-medium">
                  <CheckCircle2 size={14} className="shrink-0" /> Movimiento guardado
                </div>
              )}

              <p className="whitespace-pre-wrap">{msg.text}</p>

              {msg.movement && !msg.clarification && (
                <div className="text-xs text-slate-300 bg-slate-950/60 p-2.5 rounded-xl space-y-1 border border-slate-800">
                  <div><strong>Tipo:</strong> {msg.movement.Tipo || msg.movement.tipo}</div>
                  <div><strong>Categoría:</strong> {msg.movement.Categoría || msg.movement.categoria}</div>
                  <div><strong>Descripción:</strong> {msg.movement.Descripción || msg.movement.descripcion}</div>
                  <div><strong>Monto:</strong> $ {msg.movement.Monto ?? msg.movement.monto}</div>
                  <div><strong>Medio de pago:</strong> {msg.movement.Medio_de_Pago || msg.movement.medio_de_pago}</div>
                </div>
              )}

              {msg.clarification && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {msg.options.map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => handleClarificationClick(msg.pendingMovement, opt)}
                      disabled={loading}
                      className="bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/40 px-3 py-1.5 rounded-xl text-xs font-medium transition cursor-pointer"
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        ))}

        {loading && (
          <div className="flex justify-start">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl px-4 py-3 text-sm text-slate-400 flex items-center gap-2">
              <Loader2 size={16} className="animate-spin text-emerald-400 shrink-0" />
              Procesando...
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </main>

      {/* Input */}
      <form
        onSubmit={handleTextSubmit}
        className="shrink-0 p-2.5 sm:p-3 pb-[calc(0.625rem+env(safe-area-inset-bottom))] border-t border-slate-800 bg-slate-900/90 flex items-center gap-1.5 sm:gap-2"
      >
        <input
          type="file"
          accept="image/*"
          ref={fileInputRef}
          onChange={handleImageUpload}
          className="hidden"
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={loading}
          className="shrink-0 p-2.5 text-slate-400 hover:text-slate-100 hover:bg-slate-800 rounded-xl transition cursor-pointer"
          title="Subir foto o ticket"
        >
          <ImageIcon size={20} />
        </button>

        <button
          type="button"
          onClick={toggleRecording}
          disabled={loading}
          className={`shrink-0 p-2.5 rounded-xl transition cursor-pointer ${
            recording
              ? 'bg-red-500 text-white animate-pulse'
              : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800'
          }`}
          title={recording ? 'Detener grabación' : 'Grabar audio'}
        >
          {recording ? <Square size={20} /> : <Mic size={20} />}
        </button>

        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ej: 15000 en cervezas..."
          className="flex-1 min-w-0 bg-slate-950 border border-slate-700 rounded-xl px-3 sm:px-4 py-2.5 text-base sm:text-sm focus:outline-none focus:border-emerald-500"
        />

        <button
          type="submit"
          disabled={!input.trim() || loading}
          className="shrink-0 p-2.5 bg-emerald-500 hover:bg-emerald-600 disabled:opacity-40 text-slate-950 rounded-xl transition cursor-pointer"
        >
          <Send size={20} />
        </button>
      </form>
    </div>
  );
}