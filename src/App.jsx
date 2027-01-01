import { useState, useRef, useEffect, useMemo } from 'react';
import {
  Send, Mic, Square, Image as ImageIcon, CheckCircle2, AlertCircle,
  Loader2, Trash2, Home, MessageSquare, BarChart3, Settings,
  Users, Plus, Copy, Check, LogOut, Wallet, Download, Sparkles, X
} from 'lucide-react';
import { supabase } from './supabase';

const WEBHOOK_URL = import.meta.env.VITE_N8N_WEBHOOK_URL || 'https://vps-6269459-x.dattaweb.com/webhook/finanzas-app';

const FIXED_SUGGESTIONS = [
  { name: 'Alquiler', category: 'Vivienda' },
  { name: 'Luz', category: 'Servicios' },
  { name: 'Gas', category: 'Servicios' },
  { name: 'Internet', category: 'Servicios' },
  { name: 'Gimnasio', category: 'Salud y Deporte' },
  { name: 'Prepaga / Obra Social', category: 'Salud y Deporte' }
];

const NAV_ITEMS = [
  { id: 'home', label: 'Inicio', icon: Home },
  { id: 'chat', label: 'Chat', icon: MessageSquare },
  { id: 'reports', label: 'Reportes', icon: BarChart3 },
  { id: 'settings', label: 'Ajustes', icon: Settings }
];

const formatARS = (num) =>
  new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 }).format(Number(num || 0));

export default function App() {
  // Auth
  const [session, setSession] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authMode, setAuthMode] = useState('login'); // 'login' | 'signup'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [authError, setAuthError] = useState('');
  const [profile, setProfile] = useState(null);

  // Workspaces (Personal / Familia)
  const [workspaces, setWorkspaces] = useState([]);
  const [activeWsId, setActiveWsId] = useState(() => localStorage.getItem('finanzas_active_ws') || '');
  const [showGroupModal, setShowGroupModal] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [groupFeedback, setGroupFeedback] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);

  // Navegación
  const [activeTab, setActiveTab] = useState('home'); // 'home' | 'chat' | 'reports' | 'settings'

  // PWA Install
  const [installPrompt, setInstallPrompt] = useState(null);

  // Datos sincronizados del workspace activo
  const [movements, setMovements] = useState([]);
  const [fixedExpenses, setFixedExpenses] = useState([]);
  const [messages, setMessages] = useState([]);
  const [reports, setReports] = useState([]);

  // Chat
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [recording, setRecording] = useState(false);
  const mediaRecorderRef = useRef(null);
  const audioChunksRef = useRef([]);
  const fileInputRef = useRef(null);
  const bottomRef = useRef(null);

  // Configuración / Onboarding
  const [incomeInput, setIncomeInput] = useState('');
  const [reportEmailInput, setReportEmailInput] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [newFixedName, setNewFixedName] = useState('');
  const [newFixedCategory, setNewFixedCategory] = useState('Servicios');
  const [newFixedAmount, setNewFixedAmount] = useState('');
  const [newFixedDay, setNewFixedDay] = useState('10');

  const activeWorkspace = useMemo(
    () => workspaces.find((w) => w.id === activeWsId) || workspaces[0] || null,
    [workspaces, activeWsId]
  );

  // 0. Registrar Service Worker y capturar evento de instalación PWA
  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
    const handleBeforeInstall = (e) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    return () => window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
  }, []);

  const handleInstallApp = async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  };

  // 1. Escuchar sesión de Supabase
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setAuthLoading(false);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, sess) => {
      setSession(sess);
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  // 2. Cargar perfil y workspaces del usuario
  const loadUserData = async (uid) => {
    const [{ data: prof }, { data: wsList }] = await Promise.all([
      supabase.from('profiles').select('*').eq('id', uid).single(),
      supabase.from('workspaces').select('*').order('created_at', { ascending: true })
    ]);
    if (prof) setProfile(prof);
    if (wsList && wsList.length > 0) {
      setWorkspaces(wsList);
      setActiveWsId((prev) => (wsList.some((w) => w.id === prev) ? prev : wsList[0].id));
    }
  };

  useEffect(() => {
    if (session?.user?.id) {
      loadUserData(session.user.id);
    } else {
      setWorkspaces([]);
      setProfile(null);
    }
  }, [session]);

  // 3. Cargar datos del workspace activo + suscripción Realtime
  useEffect(() => {
    if (!activeWorkspace?.id) return;
    const wsId = activeWorkspace.id;
    localStorage.setItem('finanzas_active_ws', wsId);
    setIncomeInput(String(activeWorkspace.monthly_income || ''));
    setReportEmailInput(activeWorkspace.report_email || session?.user?.email || '');

    const fetchWorkspaceData = async () => {
      const [{ data: movs }, { data: fixed }, { data: msgs }, { data: reps }] = await Promise.all([
        supabase
          .from('movements')
          .select('*')
          .eq('workspace_id', wsId)
          .order('fecha', { ascending: false })
          .order('created_at', { ascending: false })
          .limit(200),
        supabase
          .from('fixed_expenses')
          .select('*')
          .eq('workspace_id', wsId)
          .eq('active', true)
          .order('due_day', { ascending: true }),
        supabase
          .from('chat_messages')
          .select('*')
          .eq('workspace_id', wsId)
          .order('created_at', { ascending: true })
          .limit(100),
        supabase
          .from('reports')
          .select('*')
          .eq('workspace_id', wsId)
          .order('year', { ascending: false })
          .order('month', { ascending: false })
      ]);
      setMovements(movs || []);
      setFixedExpenses(fixed || []);
      setMessages(msgs || []);
      setReports(reps || []);
    };

    fetchWorkspaceData();

    const channel = supabase
      .channel(`ws-${wsId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'movements', filter: `workspace_id=eq.${wsId}` },
        (payload) => {
          setMovements((prev) => (prev.some((m) => m.id === payload.new.id) ? prev : [payload.new, ...prev]));
        }
      )
      .on(
        'postgres_changes',
        { event: 'DELETE', schema: 'public', table: 'movements', filter: `workspace_id=eq.${wsId}` },
        (payload) => {
          setMovements((prev) => prev.filter((m) => m.id !== payload.old.id));
        }
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'chat_messages', filter: `workspace_id=eq.${wsId}` },
        (payload) => {
          setMessages((prev) => (prev.some((m) => m.id === payload.new.id) ? prev : [...prev, payload.new]));
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [activeWorkspace?.id]);

  useEffect(() => {
    if (activeTab === 'chat') {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, sending, activeTab]);

  // Cálculos de la Billetera (Mes actual)
  const walletStats = useMemo(() => {
    const now = new Date();
    const curYear = now.getFullYear();
    const curMonth = now.getMonth() + 1;

    const currentMonthMovs = movements.filter((m) => {
      if (!m.fecha) return false;
      const [y, mo] = m.fecha.split('-').map(Number);
      return y === curYear && mo === curMonth;
    });

    const extraIncome = currentMonthMovs
      .filter((m) => m.tipo === 'Ingreso')
      .reduce((acc, m) => acc + Number(m.monto || 0), 0);

    const monthExpenses = currentMonthMovs
      .filter((m) => m.tipo === 'Gasto')
      .reduce((acc, m) => acc + Number(m.monto || 0), 0);

    const baseIncome = Number(activeWorkspace?.monthly_income || 0);
    const totalIncome = baseIncome + extraIncome;
    const totalFixed = fixedExpenses.reduce((acc, f) => acc + Number(f.amount || 0), 0);
    const available = totalIncome - monthExpenses;
    const spentPct = totalIncome > 0 ? Math.min(100, Math.round((monthExpenses / totalIncome) * 100)) : 0;

    return { baseIncome, extraIncome, totalIncome, monthExpenses, totalFixed, available, spentPct, currentMonthMovs };
  }, [movements, fixedExpenses, activeWorkspace]);

  // Auth handlers
  const handleAuth = async (e) => {
    e.preventDefault();
    setAuthError('');
    if (authMode === 'signup') {
      const { error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: { data: { display_name: displayName.trim() || email.split('@')[0] } }
      });
      if (error) setAuthError(error.message);
    } else {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error) setAuthError('Email o contraseña incorrectos.');
    }
  };

  const handleLogout = async () => {
    await supabase.auth.signOut();
    localStorage.removeItem('finanzas_active_ws');
  };

  // Grupos familiares
  const handleCreateGroup = async (e) => {
    e.preventDefault();
    if (!newGroupName.trim()) return;
    setGroupFeedback('');
    const { data: ws, error } = await supabase
      .from('workspaces')
      .insert({
        name: newGroupName.trim(),
        type: 'family',
        report_email: session.user.email,
        created_by: session.user.id
      })
      .select()
      .single();

    if (error) {
      setGroupFeedback(error.message);
      return;
    }

    await supabase.from('workspace_members').insert({
      workspace_id: ws.id,
      user_id: session.user.id,
      role: 'owner'
    });

    setNewGroupName('');
    await loadUserData(session.user.id);
    setActiveWsId(ws.id);
    setShowGroupModal(false);
  };

  const handleJoinGroup = async (e) => {
    e.preventDefault();
    if (!joinCode.trim()) return;
    setGroupFeedback('');
    const { data: wsId, error } = await supabase.rpc('join_workspace_by_code', { code: joinCode.trim() });
    if (error) {
      setGroupFeedback(error.message);
      return;
    }
    setJoinCode('');
    await loadUserData(session.user.id);
    if (wsId) setActiveWsId(wsId);
    setShowGroupModal(false);
  };

  const copyInviteCode = () => {
    if (!activeWorkspace?.invite_code) return;
    navigator.clipboard.writeText(activeWorkspace.invite_code);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  // Guardar configuración / onboarding
  const handleSaveSettings = async (e) => {
    e.preventDefault();
    if (!activeWorkspace) return;
    setSavingSettings(true);
    const { data } = await supabase
      .from('workspaces')
      .update({
        monthly_income: Number(incomeInput || 0),
        report_email: reportEmailInput.trim(),
        onboarding_completed: true
      })
      .eq('id', activeWorkspace.id)
      .select()
      .single();

    if (data) {
      setWorkspaces((prev) => prev.map((w) => (w.id === data.id ? data : w)));
    }
    setSavingSettings(false);
  };

  // Gastos fijos
  const handleAddFixed = async (e) => {
    e.preventDefault();
    if (!newFixedName.trim() || !activeWorkspace) return;
    const { data } = await supabase
      .from('fixed_expenses')
      .insert({
        workspace_id: activeWorkspace.id,
        name: newFixedName.trim(),
        category: newFixedCategory,
        amount: Number(newFixedAmount || 0),
        due_day: Number(newFixedDay || 10)
      })
      .select()
      .single();

    if (data) {
      setFixedExpenses((prev) => [...prev, data].sort((a, b) => (a.due_day || 1) - (b.due_day || 1)));
      setNewFixedName('');
      setNewFixedAmount('');
    }
  };

  const handleDeleteFixed = async (id) => {
    await supabase.from('fixed_expenses').delete().eq('id', id);
    setFixedExpenses((prev) => prev.filter((f) => f.id !== id));
  };

  const handlePayFixed = async (fixed) => {
    if (!activeWorkspace || !session) return;
    const customAmount = window.prompt(`¿Cuánto pagaste de ${fixed.name}?`, String(fixed.amount));
    if (customAmount === null) return;
    const parsed = Number(customAmount);
    if (Number.isNaN(parsed) || parsed <= 0) return;

    await supabase.from('movements').insert({
      workspace_id: activeWorkspace.id,
      user_id: session.user.id,
      user_name: profile?.display_name || session.user.email.split('@')[0],
      tipo: 'Gasto',
      categoria: fixed.category || 'Servicios',
      descripcion: fixed.name,
      monto: parsed,
      medio_de_pago: 'Otro',
      origen: 'Gasto Fijo'
    });
  };

  const handleDeleteMovement = async (id) => {
    if (!window.confirm('¿Eliminar este movimiento?')) return;
    await supabase.from('movements').delete().eq('id', id);
  };

  // Exportar CSV del mes
  const exportCSV = () => {
    const rows = [
      ['Fecha', 'Usuario', 'Tipo', 'Categoría', 'Descripción', 'Monto', 'Medio de Pago', 'Origen'],
      ...walletStats.currentMonthMovs.map((m) => [
        m.fecha,
        m.user_name || '',
        m.tipo,
        m.categoria,
        `"${(m.descripcion || '').replace(/"/g, '""')}"`,
        m.monto,
        m.medio_de_pago || '',
        m.origen || ''
      ])
    ];
    const csv = rows.map((r) => r.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `finanzas-${activeWorkspace?.name || 'mes'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Chat -> Supabase + n8n
  const sendToN8n = async (payload, userLabel) => {
    if (!activeWorkspace || !session) return;
    const uName = profile?.display_name || session.user.email.split('@')[0];

    const { data: userMsg } = await supabase
      .from('chat_messages')
      .insert({
        workspace_id: activeWorkspace.id,
        user_id: session.user.id,
        user_name: uName,
        role: 'user',
        text: userLabel
      })
      .select()
      .single();

    if (userMsg) {
      setMessages((prev) => (prev.some((m) => m.id === userMsg.id) ? prev : [...prev, userMsg]));
    }

    setSending(true);
    try {
      const res = await fetch(WEBHOOK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspaceId: activeWorkspace.id,
          userId: session.user.id,
          userName: uName,
          ...payload
        })
      });

      if (!res.ok) throw new Error(`Error del servidor (${res.status})`);
      const data = await res.json();

      let botRow;
      if (data.error) {
        botRow = {
          workspace_id: activeWorkspace.id,
          role: 'bot',
          text: data.error,
          is_error: true
        };
      } else if (data.requiere_aclaracion) {
        botRow = {
          workspace_id: activeWorkspace.id,
          role: 'bot',
          text: data.pregunta_aclaracion || 'Necesito una aclaración antes de guardar:',
          clarification_data: {
            options: [data.opcion_1, data.opcion_2].filter(Boolean),
            pendingMovement: data
          }
        };
      } else {
        botRow = {
          workspace_id: activeWorkspace.id,
          role: 'bot',
          text: data.mensaje || 'Movimiento guardado correctamente.',
          movement_data: data
        };
      }

      const { data: savedBot } = await supabase.from('chat_messages').insert(botRow).select().single();
      if (savedBot) {
        setMessages((prev) => (prev.some((m) => m.id === savedBot.id) ? prev : [...prev, savedBot]));
      }
    } catch (err) {
      const { data: errBot } = await supabase
        .from('chat_messages')
        .insert({
          workspace_id: activeWorkspace.id,
          role: 'bot',
          text: `No se pudo conectar con n8n: ${err.message}`,
          is_error: true
        })
        .select()
        .single();
      if (errBot) {
        setMessages((prev) => (prev.some((m) => m.id === errBot.id) ? prev : [...prev, errBot]));
      }
    } finally {
      setSending(false);
    }
  };

  const handleTextSubmit = (e) => {
    e.preventDefault();
    if (!input.trim() || sending) return;
    const text = input.trim();
    setInput('');
    sendToN8n({ type: 'text', text }, text);
  };

  const handleClarificationClick = (movement, chosenCategory) => {
    sendToN8n({ type: 'clarification', chosenCategory, movement }, chosenCategory);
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
      recorder.onstop = () => {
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
      alert('No se pudo acceder al micrófono.');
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

  // Pantalla de carga inicial
  if (authLoading) {
    return (
      <div className="min-h-[100dvh] bg-slate-950 text-slate-100 flex items-center justify-center">
        <Loader2 className="animate-spin text-emerald-400" size={28} />
      </div>
    );
  }

  // Pantalla de Login / Registro
  if (!session) {
    return (
      <div className="min-h-[100dvh] bg-slate-950 text-slate-100 flex items-center justify-center p-4">
        <form onSubmit={handleAuth} className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-emerald-500/10 text-emerald-400 rounded-xl shrink-0">
              <Wallet size={24} />
            </div>
            <div>
              <h1 className="text-lg font-semibold">Finanzas Bot</h1>
              <p className="text-xs text-slate-400">
                {authMode === 'login' ? 'Iniciá sesión en tu cuenta' : 'Creá tu cuenta gratuita'}
              </p>
            </div>
          </div>

          {authMode === 'signup' && (
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Tu nombre (ej: Joni, José)"
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-4 py-2.5 text-base sm:text-sm focus:outline-none focus:border-emerald-500"
              required
            />
          )}

          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email"
            className="w-full bg-slate-950 border border-slate-700 rounded-xl px-4 py-2.5 text-base sm:text-sm focus:outline-none focus:border-emerald-500"
            required
          />

          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Contraseña (mín. 6 caracteres)"
            className="w-full bg-slate-950 border border-slate-700 rounded-xl px-4 py-2.5 text-base sm:text-sm focus:outline-none focus:border-emerald-500"
            minLength={6}
            required
          />

          {authError && <p className="text-xs text-red-400">{authError}</p>}

          <button
            type="submit"
            className="w-full bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-semibold py-2.5 rounded-xl text-sm transition cursor-pointer"
          >
            {authMode === 'login' ? 'Entrar' : 'Crear cuenta'}
          </button>

          <button
            type="button"
            onClick={() => {
              setAuthMode(authMode === 'login' ? 'signup' : 'login');
              setAuthError('');
            }}
            className="w-full text-xs text-slate-400 hover:text-emerald-400 transition cursor-pointer"
          >
            {authMode === 'login' ? '¿No tenés cuenta? Registrate acá' : '¿Ya tenés cuenta? Iniciá sesión'}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="h-[100dvh] w-full bg-slate-950 text-slate-100 flex flex-col md:flex-row overflow-hidden">
      {/* SIDEBAR (SOLO TABLET / ESCRITORIO) */}
      <aside className="hidden md:flex md:w-60 lg:w-64 shrink-0 flex-col justify-between border-r border-slate-800 bg-slate-900/90 p-4">
        <div className="space-y-6">
          <div className="flex items-center gap-2.5 px-2">
            <div className="p-2 bg-emerald-500/15 text-emerald-400 rounded-xl shrink-0">
              <Wallet size={20} />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm font-semibold">Finanzas Bot</h1>
              <p className="text-[11px] text-slate-400 truncate">
                {profile?.display_name || session.user.email}
              </p>
            </div>
          </div>

          <nav className="space-y-1">
            {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium cursor-pointer transition ${
                    active
                      ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/20'
                      : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-100 border border-transparent'
                  }`}
                >
                  <Icon size={18} />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-2">
          {installPrompt && (
            <button
              type="button"
              onClick={handleInstallApp}
              className="w-full flex items-center justify-center gap-2 bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-semibold text-xs py-2.5 rounded-xl cursor-pointer transition"
            >
              <Download size={15} /> Instalar App
            </button>
          )}
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs text-slate-400 hover:text-red-400 hover:bg-slate-800/60 cursor-pointer transition"
          >
            <LogOut size={15} /> Cerrar sesión
          </button>
        </div>
      </aside>

      {/* COLUMNA DERECHA (HEADER + CONTENIDO + NAV MÓVIL) */}
      <div className="flex-1 min-w-0 flex flex-col h-full overflow-hidden">
        {/* HEADER */}
        <header
  style={{ paddingTop: 'calc(0.625rem + env(safe-area-inset-top))' }}
  className="shrink-0 px-3 pb-2.5 sm:px-6 border-b border-slate-800 flex items-center justify-between gap-2 bg-slate-900/90 backdrop-blur">
          <div className="flex items-center gap-2 min-w-0">
            <div className="md:hidden p-1.5 bg-emerald-500/15 text-emerald-400 rounded-lg shrink-0">
              <Wallet size={18} />
            </div>
            <select
              value={activeWorkspace?.id || ''}
              onChange={(e) => setActiveWsId(e.target.value)}
              className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs sm:text-sm font-medium focus:outline-none focus:border-emerald-500 truncate max-w-[160px] sm:max-w-xs"
            >
              {workspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.type === 'family' ? '👨‍👩‍👧‍👦 ' : '👤 '}
                  {w.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {installPrompt && (
              <button
                type="button"
                onClick={handleInstallApp}
                className="md:hidden flex items-center gap-1 text-xs bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-semibold px-2.5 py-1.5 rounded-lg cursor-pointer transition"
              >
                <Download size={13} /> Instalar
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowGroupModal(true)}
              className="flex items-center gap-1 text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 px-2.5 py-1.5 rounded-lg cursor-pointer transition"
              title="Grupos familiares"
            >
              <Users size={14} />
              <span className="hidden sm:inline">Grupos</span>
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="md:hidden p-1.5 text-slate-400 hover:text-red-400 border border-slate-800 rounded-lg cursor-pointer transition"
              title="Cerrar sesión"
            >
              <LogOut size={15} />
            </button>
          </div>
        </header>

        {/* CONTENIDO PRINCIPAL */}
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {/* TAB 1: INICIO (BILLETERA) */}
          {activeTab === 'home' && (
            <main className="flex-1 overflow-y-auto p-3 sm:p-6">
              <div className="max-w-5xl w-full mx-auto space-y-5">
                {activeWorkspace && !activeWorkspace.onboarding_completed && (
                  <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-2xl p-4 flex items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-1.5 text-emerald-400 text-xs font-semibold">
                        <Sparkles size={14} /> Configurá tu billetera
                      </div>
                      <p className="text-xs text-slate-300">
                        Cargá tu sueldo base y gastos fijos (luz, gas, gimnasio) para ver tu saldo real del mes.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab('settings')}
                      className="shrink-0 bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-semibold text-xs px-3 py-2 rounded-xl cursor-pointer"
                    >
                      Configurar
                    </button>
                  </div>
                )}

                {/* Tarjeta Billetera */}
                <section className="bg-gradient-to-br from-slate-900 to-slate-900/70 border border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-xs text-slate-400">Saldo disponible del mes</p>
                      <h2 className={`text-2xl sm:text-3xl font-bold mt-0.5 ${walletStats.available < 0 ? 'text-red-400' : 'text-emerald-400'}`}>
                        {formatARS(walletStats.available)}
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab('chat')}
                      className="bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-semibold text-xs px-3.5 py-2 rounded-xl flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      <Plus size={14} /> Cargar gasto
                    </button>
                  </div>

                  {/* Barra de progreso */}
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px] text-slate-400">
                      <span>Gastado: {walletStats.spentPct}% del ingreso</span>
                      <span>Fijos est.: {formatARS(walletStats.totalFixed)}</span>
                    </div>
                    <div className="h-2 bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all ${walletStats.spentPct > 85 ? 'bg-red-500' : 'bg-emerald-500'}`}
                        style={{ width: `${walletStats.spentPct}%` }}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3.5">
                      <p className="text-[11px] text-slate-400">Ingresos del mes</p>
                      <p className="text-sm sm:text-lg font-semibold text-emerald-300 mt-0.5">
                        {formatARS(walletStats.totalIncome)}
                      </p>
                    </div>
                    <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3.5">
                      <p className="text-[11px] text-slate-400">Gastos del mes</p>
                      <p className="text-sm sm:text-lg font-semibold text-rose-300 mt-0.5">
                        {formatARS(walletStats.monthExpenses)}
                      </p>
                    </div>
                  </div>
                </section>

                {/* Gastos Fijos rápidos */}
                {fixedExpenses.length > 0 && (
                  <section className="space-y-2.5">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 px-1">
                      Gastos fijos mensuales
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      {fixedExpenses.map((f) => (
                        <div
                          key={f.id}
                          className="bg-slate-900 border border-slate-800 rounded-xl p-3.5 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-medium truncate">{f.name}</p>
                            <p className="text-xs text-slate-400">
                              {formatARS(f.amount)} · Día {f.due_day || '-'}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => handlePayFixed(f)}
                            className="shrink-0 text-xs bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 px-2.5 py-1.5 rounded-lg cursor-pointer"
                          >
                            Pagar
                          </button>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {/* Últimos movimientos */}
                <section className="space-y-2.5">
                  <div className="flex items-center justify-between px-1">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                      Últimos movimientos ({movements.length})
                    </h3>
                    <button
                      type="button"
                      onClick={exportCSV}
                      className="text-xs text-emerald-400 hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <Download size={13} /> CSV
                    </button>
                  </div>

                  {movements.length === 0 ? (
                    <div className="bg-slate-900/50 border border-slate-800 rounded-2xl p-6 text-center text-xs text-slate-400">
                      Todavía no hay movimientos en este espacio. Andá a la pestaña <strong>Chat</strong> para cargar tu primer gasto.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {movements.slice(0, 30).map((m) => (
                        <div
                          key={m.id}
                          className="bg-slate-900 border border-slate-800 rounded-xl p-3.5 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-medium truncate">{m.descripcion || m.categoria}</p>
                            <p className="text-xs text-slate-400 truncate">
                              {m.categoria} · {m.fecha} {m.user_name ? `· ${m.user_name}` : ''}
                            </p>
                          </div>
                          <div className="flex items-center gap-2.5 shrink-0">
                            <span
                              className={`text-sm font-semibold ${
                                m.tipo === 'Ingreso' ? 'text-emerald-400' : 'text-slate-100'
                              }`}
                            >
                              {m.tipo === 'Ingreso' ? '+' : '-'}
                              {formatARS(m.monto)}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleDeleteMovement(m.id)}
                              className="p-1 text-slate-500 hover:text-red-400 cursor-pointer"
                              title="Eliminar"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            </main>
          )}

          {/* TAB 2: CHAT SINCRONIZADO */}
          {activeTab === 'chat' && (
            <>
              <main className="flex-1 min-h-0 p-3 sm:p-6 overflow-y-auto overflow-x-hidden">
                <div className="max-w-3xl w-full mx-auto space-y-3">
                  {messages.length === 0 && (
                    <div className="flex justify-start">
                      <div className="max-w-[85%] rounded-2xl px-4 py-3 text-sm bg-slate-900 border border-slate-800 text-slate-200">
                        ¡Hola! Escribí un gasto o ingreso, mandá un audio o subí la foto de un ticket. Todo lo que cargues acá se sincroniza en vivo con {activeWorkspace?.name}.
                      </div>
                    </div>
                  )}

                  {messages.map((msg) => {
                    const isMine = msg.role === 'user' && msg.user_id === session.user.id;
                    const mov = msg.movement_data;
                    const clar = msg.clarification_data;

                    return (
                      <div key={msg.id} className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}>
                        <div
                          className={`max-w-[88%] sm:max-w-[78%] break-words rounded-2xl px-3.5 py-2.5 text-sm space-y-2 ${
                            msg.role === 'user'
                              ? isMine
                                ? 'bg-emerald-600 text-white rounded-br-sm'
                                : 'bg-sky-900/70 border border-sky-700/50 text-sky-50 rounded-bl-sm'
                              : msg.is_error
                              ? 'bg-red-950/60 border border-red-800 text-red-200 rounded-bl-sm'
                              : 'bg-slate-900 border border-slate-800 text-slate-100 rounded-bl-sm'
                          }`}
                        >
                          {msg.role === 'user' && !isMine && msg.user_name && (
                            <p className="text-[11px] font-semibold text-sky-300">{msg.user_name}</p>
                          )}

                          {msg.is_error && (
                            <div className="flex items-center gap-1.5 text-red-400 text-xs font-medium">
                              <AlertCircle size={14} className="shrink-0" /> Error
                            </div>
                          )}

                          {mov && !clar && (
                            <div className="flex items-center gap-1.5 text-emerald-400 text-xs font-medium">
                              <CheckCircle2 size={14} className="shrink-0" /> Movimiento guardado
                            </div>
                          )}

                          <p className="whitespace-pre-wrap">{msg.text}</p>

                          {mov && !clar && (
                            <div className="text-xs text-slate-300 bg-slate-950/60 p-2.5 rounded-xl space-y-1 border border-slate-800">
                              <div><strong>Tipo:</strong> {mov.Tipo || mov.tipo}</div>
                              <div><strong>Categoría:</strong> {mov.Categoría || mov.categoria}</div>
                              <div><strong>Descripción:</strong> {mov.Descripción || mov.descripcion}</div>
                              <div><strong>Monto:</strong> {formatARS(mov.Monto ?? mov.monto)}</div>
                              <div><strong>Medio de pago:</strong> {mov.Medio_de_Pago || mov.medio_de_pago || 'Otro'}</div>
                            </div>
                          )}

                          {clar?.options?.length > 0 && (
                            <div className="flex flex-wrap gap-2 pt-1">
                              {clar.options.map((opt) => (
                                <button
                                  key={opt}
                                  type="button"
                                  onClick={() => handleClarificationClick(clar.pendingMovement, opt)}
                                  disabled={sending}
                                  className="bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/40 px-3 py-1.5 rounded-xl text-xs font-medium transition cursor-pointer"
                                >
                                  {opt}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}

                  {sending && (
                    <div className="flex justify-start">
                      <div className="bg-slate-900 border border-slate-800 rounded-2xl px-4 py-3 text-sm text-slate-400 flex items-center gap-2">
                        <Loader2 size={16} className="animate-spin text-emerald-400 shrink-0" />
                        Procesando...
                      </div>
                    </div>
                  )}
                  <div ref={bottomRef} />
                </div>
              </main>

              <form
                onSubmit={handleTextSubmit}
                className="shrink-0 p-2.5 sm:px-6 border-t border-slate-800 bg-slate-900/90"
              >
                <div className="max-w-3xl w-full mx-auto flex items-center gap-1.5 sm:gap-2">
                  <input type="file" accept="image/*" ref={fileInputRef} onChange={handleImageUpload} className="hidden" />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={sending}
                    className="shrink-0 p-2.5 text-slate-400 hover:text-slate-100 hover:bg-slate-800 rounded-xl cursor-pointer"
                    title="Subir ticket o foto"
                  >
                    <ImageIcon size={20} />
                  </button>

                  <button
                    type="button"
                    onClick={toggleRecording}
                    disabled={sending}
                    className={`shrink-0 p-2.5 rounded-xl cursor-pointer ${
                      recording ? 'bg-red-500 text-white animate-pulse' : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800'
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
                    className="flex-1 min-w-0 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-base sm:text-sm focus:outline-none focus:border-emerald-500"
                  />

                  <button
                    type="submit"
                    disabled={!input.trim() || sending}
                    className="shrink-0 p-2.5 bg-emerald-500 hover:bg-emerald-600 disabled:opacity-40 text-slate-950 rounded-xl cursor-pointer"
                  >
                    <Send size={20} />
                  </button>
                </div>
              </form>
            </>
          )}

          {/* TAB 3: REPORTES */}
          {activeTab === 'reports' && (
            <main className="flex-1 overflow-y-auto p-3 sm:p-6">
              <div className="max-w-4xl w-full mx-auto space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-semibold">Reportes mensuales</h2>
                  <button
                    type="button"
                    onClick={exportCSV}
                    className="text-xs bg-slate-800 hover:bg-slate-700 text-emerald-300 px-3 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download size={14} /> Descargar CSV del mes
                  </button>
                </div>

                {reports.length === 0 ? (
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 text-center space-y-2">
                    <BarChart3 className="mx-auto text-slate-500" size={28} />
                    <p className="text-sm font-medium">Todavía no hay reportes cerrados</p>
                    <p className="text-xs text-slate-400">
                      El día 1 de cada mes la IA analiza tus gastos, guarda el reporte acá y te lo manda a{' '}
                      <strong>{activeWorkspace?.report_email || session.user.email}</strong>.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {reports.map((r) => (
                      <article key={r.id} className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <h3 className="font-semibold text-sm">
                            Reporte {String(r.month).padStart(2, '0')}/{r.year}
                          </h3>
                          <span className="text-xs text-emerald-400 font-medium">Ahorro: {formatARS(r.savings)}</span>
                        </div>
                        <div className="grid grid-cols-2 gap-2 text-xs">
                          <div className="bg-slate-950 p-2.5 rounded-xl border border-slate-800">
                            Ingresos: <strong>{formatARS(r.total_income)}</strong>
                          </div>
                          <div className="bg-slate-950 p-2.5 rounded-xl border border-slate-800">
                            Gastos: <strong>{formatARS(r.total_expenses)}</strong>
                          </div>
                        </div>
                        {r.summary_md && (
                          <p className="text-xs text-slate-300 whitespace-pre-wrap leading-relaxed">{r.summary_md}</p>
                        )}
                      </article>
                    ))}
                  </div>
                )}
              </div>
            </main>
          )}

          {/* TAB 4: CONFIGURACIÓN (SUELDO + GASTOS FIJOS + CÓDIGO) */}
          {activeTab === 'settings' && (
            <main className="flex-1 overflow-y-auto p-3 sm:p-6">
              <div className="max-w-3xl w-full mx-auto space-y-5">
                {activeWorkspace && (
                  <section className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-xs text-slate-400">Código de invitación de "{activeWorkspace.name}"</p>
                      <p className="text-lg font-mono font-bold tracking-widest text-emerald-400">
                        {activeWorkspace.invite_code}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={copyInviteCode}
                      className="bg-slate-800 hover:bg-slate-700 text-xs px-3 py-2 rounded-xl flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedCode ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
                      {copiedCode ? 'Copiado' : 'Copiar'}
                    </button>
                  </section>
                )}

                <form onSubmit={handleSaveSettings} className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
                  <h3 className="text-sm font-semibold">Billetera e Ingresos</h3>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Sueldo / Ingreso mensual base (ARS)</label>
                    <input
                      type="number"
                      value={incomeInput}
                      onChange={(e) => setIncomeInput(e.target.value)}
                      placeholder="Ej: 1200000"
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-base sm:text-sm focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Email para recibir el reporte mensual</label>
                    <input
                      type="email"
                      value={reportEmailInput}
                      onChange={(e) => setReportEmailInput(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-base sm:text-sm focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={savingSettings}
                    className="w-full bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-semibold py-2.5 rounded-xl text-sm cursor-pointer"
                  >
                    {savingSettings ? 'Guardando...' : 'Guardar configuración'}
                  </button>
                </form>

                <section className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
                  <h3 className="text-sm font-semibold">Gastos fijos mensuales</h3>

                  <div className="flex flex-wrap gap-1.5">
                    {FIXED_SUGGESTIONS.map((s) => (
                      <button
                        key={s.name}
                        type="button"
                        onClick={() => {
                          setNewFixedName(s.name);
                          setNewFixedCategory(s.category);
                        }}
                        className="text-[11px] bg-slate-800 hover:bg-slate-700 text-slate-300 px-2.5 py-1 rounded-lg cursor-pointer"
                      >
                        + {s.name}
                      </button>
                    ))}
                  </div>

                  <form onSubmit={handleAddFixed} className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={newFixedName}
                      onChange={(e) => setNewFixedName(e.target.value)}
                      placeholder="Nombre (ej: Luz, Gimnasio)"
                      className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-base sm:text-sm focus:outline-none focus:border-emerald-500"
                      required
                    />
                    <input
                      type="number"
                      value={newFixedAmount}
                      onChange={(e) => setNewFixedAmount(e.target.value)}
                      placeholder="Monto estimado ($)"
                      className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-base sm:text-sm focus:outline-none focus:border-emerald-500"
                      required
                    />
                    <input
                      type="number"
                      min="1"
                      max="31"
                      value={newFixedDay}
                      onChange={(e) => setNewFixedDay(e.target.value)}
                      placeholder="Día vencimiento (1-31)"
                      className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-base sm:text-sm focus:outline-none focus:border-emerald-500"
                    />
                    <button
                      type="submit"
                      className="bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 font-medium py-2 rounded-xl text-sm cursor-pointer"
                    >
                      Agregar gasto fijo
                    </button>
                  </form>

                  {fixedExpenses.length > 0 && (
                    <div className="space-y-1.5 pt-2">
                      {fixedExpenses.map((f) => (
                        <div
                          key={f.id}
                          className="flex items-center justify-between bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs"
                        >
                          <span>
                            <strong>{f.name}</strong> · {formatARS(f.amount)} (Día {f.due_day})
                          </span>
                          <button
                            type="button"
                            onClick={() => handleDeleteFixed(f.id)}
                            className="text-slate-500 hover:text-red-400 cursor-pointer"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            </main>
          )}
        </div>

        {/* BARRA DE NAVEGACIÓN INFERIOR (SOLO MÓVIL) */}
        <nav className="md:hidden shrink-0 grid grid-cols-4 border-t border-slate-800 bg-slate-900/95 pb-[env(safe-area-inset-bottom)]">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`flex flex-col items-center justify-center py-2.5 gap-0.5 text-[11px] font-medium cursor-pointer transition ${
                  active ? 'text-emerald-400' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon size={19} />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* MODAL DE GRUPOS FAMILIARES */}
      {showGroupModal && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-base">Grupos familiares</h3>
              <button
                type="button"
                onClick={() => setShowGroupModal(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreateGroup} className="space-y-2">
              <label className="text-xs text-slate-400">Crear un grupo nuevo (Familia, Pareja, Casa)</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                  placeholder="Ej: Familia Villalón"
                  className="flex-1 min-w-0 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-base sm:text-sm focus:outline-none focus:border-emerald-500"
                />
                <button
                  type="submit"
                  className="shrink-0 bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-semibold text-xs px-3 rounded-xl cursor-pointer"
                >
                  Crear
                </button>
              </div>
            </form>

            <div className="border-t border-slate-800 pt-3">
              <form onSubmit={handleJoinGroup} className="space-y-2">
                <label className="text-xs text-slate-400">Unirme con un código de invitación</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value)}
                    placeholder="Ej: A4F92C"
                    className="flex-1 min-w-0 uppercase bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-base sm:text-sm focus:outline-none focus:border-emerald-500"
                  />
                  <button
                    type="submit"
                    className="shrink-0 bg-slate-800 hover:bg-slate-700 text-emerald-300 font-semibold text-xs px-3 rounded-xl cursor-pointer"
                  >
                    Unirme
                  </button>
                </div>
              </form>
            </div>

            {groupFeedback && <p className="text-xs text-red-400">{groupFeedback}</p>}
          </div>
        </div>
      )}
    </div>
  );
}