import { Button } from "@/src/components/ui/button";
import { Label } from "@/src/components/ui/label";
import { Input } from "@/src/components/ui/input";
import { useEffect, useRef, useState, type FormEvent, type MouseEvent, type Ref } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  Heart,
  LoaderCircle,
} from "@/src/components/icons";
import { ApiError, fetchAuthProviders, login, register, startGoogleAuth } from "../api";
import { isAppPath } from "../appRoute";
import * as analytics from "../analytics";
import {
  GOOGLE_AUTH_ERROR_MESSAGES,
  isGoogleAuthErrorCode,
} from "../../shared/googleAuth";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, passwordPolicyError } from "../../shared/passwordPolicy";
import { PasswordRules } from "./PasswordRules";
import type { BootstrapData } from "../types";
import { Brand } from "./Brand";
import { FORGOT_EMAIL_KEY } from "./ForgotPasswordPage";
import { GoogleIcon } from "./GoogleIcon";
import { Nino } from "./Nino";

type AuthMode = "login" | "register";

const MODE_PATH: Record<AuthMode, string> = {
  login: "/login",
  register: "/cadastro",
};

const TECHNICAL_ERROR = "Ops, tropeçamos aqui. Tente de novo em instantes.";
const DUPLICATE_ACCOUNT_ERROR =
  'Não foi possível criar a conta com esse e-mail. Se você já tem cadastro, use "Entre por aqui" abaixo.';

// O servidor só exige "@" no e-mail (contas antigas podem ter domínio sem ponto); o cadastro é mais estrito.
const LOGIN_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+$/;
const REGISTER_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type FieldErrors = { email?: string; password?: string };

/** `/cadastro` abre a tela já em criar conta (é o destino do CTA da landing); qualquer outro caminho abre o login. */
function initialMode(): AuthMode {
  // Convite do condomínio (/app/condominio?codigo=): quase sempre é gente nova, então abre em criar conta.
  if (/\/condominio\/?$/.test(window.location.pathname) && new URLSearchParams(window.location.search).has("codigo")) return "register";
  return window.location.pathname === MODE_PATH.register ? "register" : "login";
}

function consumeInitialAuthError(): string {
  const params = new URLSearchParams(window.location.search);
  const code = params.get("auth_error");
  if (!code) return "";
  params.delete("auth_error");
  const cleanUrl = `${window.location.pathname}${params.size ? `?${params}` : ""}${window.location.hash}`;
  window.history.replaceState(window.history.state, "", cleanUrl);
  return isGoogleAuthErrorCode(code) ? GOOGLE_AUTH_ERROR_MESSAGES[code] : TECHNICAL_ERROR;
}

/** Falha de rede ou 5xx vira uma frase única; 4xx traz a mensagem do servidor, sem texto técnico cru. */
function authErrorMessage(err: unknown, mode: AuthMode): string {
  if (!(err instanceof ApiError) || err.status === 0 || err.status >= 500) return TECHNICAL_ERROR;
  if (mode === "register" && err.status === 409) return DUPLICATE_ACCOUNT_ERROR;
  return err.message || TECHNICAL_ERROR;
}

export function AuthPage({
  onAuthenticated,
}: {
  onAuthenticated: (
    data: BootstrapData,
    options?: { promptCreateEnxoval?: boolean },
  ) => void;
}) {
  const [mode, setModeState] = useState<AuthMode>(initialMode);
  // O e-mail digitado acompanha a pessoa entre entrar e criar conta; a senha não.
  const [email, setEmail] = useState("");
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [oauthError, setOauthError] = useState(consumeInitialAuthError);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const shouldFocusHeading = useRef(false);

  useEffect(() => {
    let active = true;
    fetchAuthProviders().then((providers) => {
      if (active) setGoogleEnabled(providers.google);
    });
    return () => {
      active = false;
    };
  }, []);

  // Ao trocar de modo, a URL acompanha (para recarregar ou compartilhar manter o modo). Na abertura
  // ela não muda, para não perder o endereço de quem chegou aqui vindo de outra rota.
  const setMode = (next: AuthMode) => {
    shouldFocusHeading.current = true;
    setOauthError("");
    setModeState(next);
    window.history.replaceState({}, "", MODE_PATH[next]);
  };
  useEffect(() => {
    document.title =
      mode === "register"
        ? "Sua casa começa aqui | Casa Mia"
        : "Que bom te rever | Casa Mia";
    // O link clicado desmonta com o painel: o foco vai para o título do novo modo.
    if (shouldFocusHeading.current) {
      shouldFocusHeading.current = false;
      headingRef.current?.focus();
    }
  }, [mode]);

  return (
    <main className="auth-shell">
      <header className="auth-topbar">
        <a href="/" className="brand-link">
          <Brand />
        </a>
        <a href="/" className="auth-back">
          <ArrowLeft size={16} aria-hidden="true" /> Voltar ao início
        </a>
      </header>

      <div className="auth-door">
        <div className="auth-card">
          <nav className="auth-mode-switch" aria-label="Modo de acesso">
            <SwitchLink mode="login" current={mode === "login"} onSwitch={() => { if (mode !== "login") setMode("login"); }}>
              Entrar
            </SwitchLink>
            <SwitchLink mode="register" current={mode === "register"} onSwitch={() => { if (mode !== "register") setMode("register"); }}>
              Criar conta
            </SwitchLink>
          </nav>
          <header className="auth-heading auth-heading-1b">
            <Nino pose={mode === "register" ? "happy" : "wave"} size={52} className="auth-nino-inline" />
            <div className="auth-heading-1b-copy">
              <h1 ref={headingRef} tabIndex={-1} id="auth-title">
                {mode === "register" ? "Sua casa começa aqui." : "Que bom te rever."}
              </h1>
              <p>
                {mode === "register"
                  ? "Tudo no lugar certo com o Nino."
                  : "Continue sua casa nova com calma."}
              </p>
            </div>
          </header>
          {mode === "register" ? (
            <RegisterPanel
              email={email}
              onEmailChange={setEmail}
              googleEnabled={googleEnabled}
              initialError={oauthError}
              onClearInitialError={() => setOauthError("")}
            />
          ) : (
            <LoginPanel
              email={email}
              onEmailChange={setEmail}
              googleEnabled={googleEnabled}
              initialError={oauthError}
              onClearInitialError={() => setOauthError("")}
              onAuthenticated={onAuthenticated}
            />
          )}
        </div>
        <p className="auth-footnote">
          Pequenos planos. Grandes começos. <Heart size={12} aria-hidden="true" />
        </p>
      </div>
    </main>
  );
}

function PasswordToggle({
  visible,
  onToggle,
}: {
  visible: boolean;
  onToggle: () => void;
}) {
  return (
    <Button variant="brand" size="brand"
      type="button"
      aria-label={visible ? "Ocultar senha" : "Mostrar senha"}
      aria-pressed={visible}
      onClick={onToggle}
    >
      {visible ? <EyeOff size={19} aria-hidden="true" /> : <Eye size={19} aria-hidden="true" />}
    </Button>
  );
}

/**
 * Mensagem junto do campo. O elemento fica sempre montado e só recebe texto no envio: a região viva
 * (role="alert") anuncia a mensagem mesmo quando o campo já está focado e o focus() não dispara nada.
 */
function FieldError({ id, message }: { id: string; message?: string }) {
  return (
    <p id={id} role="alert" className="auth-hint is-error">
      {message ?? ""}
    </p>
  );
}

function EmailField({
  id,
  value,
  onChange,
  error,
  inputRef,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  inputRef: Ref<HTMLInputElement>;
}) {
  return (
    <div className="auth-field">
      <Label htmlFor={id}>Seu e-mail</Label>
      <Input
        ref={inputRef}
        type="email"
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="voce@exemplo.com"
        autoComplete="email"
        inputMode="email"
        autoCapitalize="none"
        spellCheck={false}
        required
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
      />
      <FieldError id={`${id}-error`} message={error} />
    </div>
  );
}

/** Link de troca de modo: abre em nova aba normalmente; o clique simples só troca o painel. */
function SwitchLink({ mode, current, onSwitch, children }: { mode: AuthMode; current?: boolean; onSwitch: () => void; children: string }) {
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    onSwitch();
  };
  return (
    <a href={MODE_PATH[mode]} className="auth-switch-link" aria-current={current ? "page" : undefined} onClick={onClick}>
      {children}
    </a>
  );
}

function SubmitLabel({ submitting, idle, busy }: { submitting: boolean; idle: string; busy: string }) {
  return submitting ? (
    <>
      <LoaderCircle size={18} className="animate-spin" aria-hidden="true" />
      {busy}
    </>
  ) : (
    <>
      {idle}
      <ArrowRight size={18} aria-hidden="true" />
    </>
  );
}

function GoogleAuthBlock({
  busy,
  disabled,
  onClick,
}: {
  busy: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <div className="auth-google-block">
      <Button
        variant="brand"
        size="brand"
        type="button"
        className="auth-google-button"
        aria-disabled={busy || disabled}
        aria-busy={busy}
        onClick={onClick}
      >
        {busy ? (
          <>
            <LoaderCircle size={18} className="animate-spin" aria-hidden="true" />
            Conectando com o Google…
          </>
        ) : (
          <>
            <GoogleIcon size={18} />
            Continuar com Google
          </>
        )}
      </Button>
      <div className="auth-divider" aria-hidden="true">
        <span>ou</span>
      </div>
    </div>
  );
}

function LoginPanel({
  email,
  onEmailChange,
  googleEnabled,
  initialError,
  onClearInitialError,
  onAuthenticated,
}: {
  email: string;
  onEmailChange: (value: string) => void;
  googleEnabled: boolean;
  initialError: string;
  onClearInitialError: () => void;
  onAuthenticated: (data: BootstrapData) => void;
}) {
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const displayError = error || initialError;

  async function continueWithGoogle() {
    if (submitting || googleSubmitting) return;
    setGoogleSubmitting(true);
    setError("");
    onClearInitialError();
    try {
      const returnTo = isAppPath(window.location.pathname) ? window.location.pathname : undefined;
      const { url } = await startGoogleAuth({ mode: "login", returnTo });
      window.location.assign(url);
    } catch (err) {
      setError(authErrorMessage(err, "login"));
      setGoogleSubmitting(false);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (submitting || googleSubmitting) return;
    onClearInitialError();
    const errors: FieldErrors = {};
    const typed = email.trim();
    if (!typed) errors.email = "Digite seu e-mail.";
    else if (!LOGIN_EMAIL_PATTERN.test(typed)) errors.email = "Confira o e-mail: use o formato nome@exemplo.com.";
    if (!password) errors.password = "Digite sua senha.";
    setFieldErrors(errors);
    if (errors.email || errors.password) {
      setError("");
      (errors.email ? emailRef : passwordRef).current?.focus();
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const data = await login(typed, password);
      if (data.user.mustChangePassword) {
        if (!isAppPath(window.location.pathname)) window.history.replaceState({}, "", "/change-password");
        onAuthenticated(data);
        return;
      }
      // Conta sem enxoval ainda (cadastro feito, funil não terminado): retoma em /comecar.
      if (data.enxovais.length === 0) {
        window.location.assign("/comecar");
        return;
      }
      if (!isAppPath(window.location.pathname)) window.history.replaceState({}, "", "/app");
      onAuthenticated(data);
    } catch (err) {
      setError(authErrorMessage(err, "login"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section
      id="auth-panel-login"
      className={googleEnabled ? "auth-panel auth-panel-has-google" : "auth-panel"}
      aria-labelledby="auth-title"
    >
      {googleEnabled && (
        <GoogleAuthBlock
          busy={googleSubmitting}
          disabled={submitting}
          onClick={() => void continueWithGoogle()}
        />
      )}
      <form onSubmit={submit} className="auth-form auth-fields" noValidate>
        <EmailField
          id="auth-email"
          value={email}
          inputRef={emailRef}
          error={fieldErrors.email}
          onChange={(value) => {
            onEmailChange(value);
            setFieldErrors((prev) => ({ ...prev, email: undefined }));
          }}
        />
        <div className="auth-field">
          <Label htmlFor="auth-password">Sua senha</Label>
          <span className="password-field">
            <Input
              ref={passwordRef}
              type={visible ? "text" : "password"}
              id="auth-password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setFieldErrors((prev) => ({ ...prev, password: undefined }));
              }}
              placeholder="Digite sua senha"
              autoComplete="current-password"
              required
              aria-invalid={fieldErrors.password ? true : undefined}
              aria-describedby={fieldErrors.password ? "auth-password-error" : undefined}
            />
            <PasswordToggle visible={visible} onToggle={() => setVisible(!visible)} />
          </span>
          <FieldError id="auth-password-error" message={fieldErrors.password} />
          <a
            className="auth-forgot"
            href="/esqueci-senha"
            onClick={() => {
              // Leva o e-mail já digitado para a próxima tela (fica só na sessão, nunca na URL).
              try {
                if (email.trim())
                  sessionStorage.setItem(FORGOT_EMAIL_KEY, email.trim());
              } catch {
                /* Sem armazenamento, a pessoa digita o e-mail de novo. */
              }
            }}
          >
            Esqueci minha senha
          </a>
        </div>
        {displayError && (
          <div className="form-error" role="alert">
            {displayError}
          </div>
        )}
        <Button variant="brand" size="brand"
          type="submit"
          aria-disabled={submitting || googleSubmitting}
          aria-busy={submitting}
          className="button button-dark"
        >
          <SubmitLabel submitting={submitting} idle="Entrar no meu enxoval" busy="Entrando…" />
        </Button>
      </form>
      {googleEnabled && (
        <p className="auth-google-legal">
          Ao continuar com o Google, você concorda com os{" "}
          <a href="/termos" target="_blank" rel="noopener">
            Termos de Uso
            <span className="sr-only"> (abre em nova aba)</span>
          </a>{" "}
          e a{" "}
          <a href="/privacidade" target="_blank" rel="noopener">
            Política de Privacidade
            <span className="sr-only"> (abre em nova aba)</span>
          </a>
          .
        </p>
      )}
    </section>
  );
}

function RegisterPanel({
  email,
  onEmailChange,
  googleEnabled,
  initialError,
  onClearInitialError,
}: {
  email: string;
  onEmailChange: (value: string) => void;
  googleEnabled: boolean;
  initialError: string;
  onClearInitialError: () => void;
}) {
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const [passwordFocused, setPasswordFocused] = useState(false);
  // Consentimento de marketing por e-mail: separado da política e desmarcado por padrão (LGPD).
  const [emailMarketing, setEmailMarketing] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const blurTimer = useRef<number>(undefined);
  const displayError = error || initialError;

  useEffect(() => () => window.clearTimeout(blurTimer.current), []);

  // Recolher as regras no mousedown deslocaria a caixa de consentimento e o botão sob o ponteiro e o
  // clique se perderia; por isso o recolhimento espera um instante e o foco seguinte o cancela.
  const onPasswordFocus = () => {
    window.clearTimeout(blurTimer.current);
    setPasswordFocused(true);
  };
  const onPasswordBlur = () => {
    window.clearTimeout(blurTimer.current);
    blurTimer.current = window.setTimeout(() => setPasswordFocused(false), 200);
  };

  const showRules = passwordFocused || password !== "";
  const passwordDescribedBy = [fieldErrors.password ? "register-password-error" : "", "register-password-hint"]
    .filter(Boolean)
    .join(" ");

  async function continueWithGoogle() {
    if (submitting || googleSubmitting) return;
    setGoogleSubmitting(true);
    setError("");
    onClearInitialError();
    analytics.capture("signup_submit", { method: "google" });
    try {
      const { url } = await startGoogleAuth({ mode: "register", emailMarketing });
      window.location.assign(url);
    } catch (err) {
      setError(authErrorMessage(err, "register"));
      setGoogleSubmitting(false);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (submitting || googleSubmitting) return;
    onClearInitialError();
    const errors: FieldErrors = {};
    const typed = email.trim();
    if (!typed) errors.email = "Digite seu e-mail.";
    else if (!REGISTER_EMAIL_PATTERN.test(typed)) errors.email = "Confira o e-mail: use o formato nome@exemplo.com.";
    if (!password) errors.password = "Digite sua senha.";
    else {
      const weak = passwordPolicyError(password);
      if (weak) errors.password = weak;
    }
    setFieldErrors(errors);
    if (errors.email || errors.password) {
      setError("");
      (errors.email ? emailRef : passwordRef).current?.focus();
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const data = await register(typed, password, { emailMarketing });
      // Conta criada: o funil de perguntas monta o plano e o primeiro enxoval a seguir. Quando o e-mail
      // ainda precisa ser confirmado, o app mostra antes a tela de confirmação.
      window.location.assign(data.user.emailVerified === false ? "/app" : "/comecar");
    } catch (err) {
      setError(authErrorMessage(err, "register"));
      setSubmitting(false);
    }
  }

  return (
    <section
      id="auth-panel-register"
      className={googleEnabled ? "auth-panel auth-panel-has-google" : "auth-panel"}
      aria-labelledby="auth-title"
    >
      {googleEnabled && (
        <GoogleAuthBlock
          busy={googleSubmitting}
          disabled={submitting}
          onClick={() => void continueWithGoogle()}
        />
      )}
      <form onSubmit={submit} className="auth-form auth-fields" noValidate>
        <EmailField
          id="register-email"
          value={email}
          inputRef={emailRef}
          error={fieldErrors.email}
          onChange={(value) => {
            onEmailChange(value);
            setFieldErrors((prev) => ({ ...prev, email: undefined }));
          }}
        />
        <div className="auth-field">
          <Label htmlFor="register-password">Crie uma senha</Label>
          <span className="password-field" onFocus={onPasswordFocus} onBlur={onPasswordBlur}>
            <Input
              ref={passwordRef}
              type={visible ? "text" : "password"}
              id="register-password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setFieldErrors((prev) => ({ ...prev, password: undefined }));
                setError("");
              }}
              placeholder={`${PASSWORD_MIN_LENGTH} ou mais caracteres`}
              autoComplete="new-password"
              aria-invalid={fieldErrors.password ? true : undefined}
              aria-describedby={passwordDescribedBy}
              maxLength={PASSWORD_MAX_LENGTH}
              required
            />
            <PasswordToggle visible={visible} onToggle={() => setVisible(!visible)} />
          </span>
          <FieldError id="register-password-error" message={fieldErrors.password} />
          {showRules ? (
            <PasswordRules password={password} id="register-password-hint" />
          ) : (
            <p id="register-password-hint" className="auth-hint">
              Com letras, números e um caractere especial.
            </p>
          )}
        </div>
        <label className="auth-optin">
          <input
            type="checkbox"
            checked={emailMarketing}
            onChange={(e) => setEmailMarketing(e.target.checked)}
          />
          <span>
            Quero receber por e-mail lembretes da mudança e dicas para montar a casa. Dá para cancelar a qualquer
            momento.
          </span>
        </label>
        {displayError && (
          <div className="form-error" role="alert">
            {displayError}
          </div>
        )}
        <p className="auth-legal">
          Ao criar a conta, você concorda com os{" "}
          <a href="/termos" target="_blank" rel="noopener">
            Termos de Uso
            <span className="sr-only"> (abre em nova aba)</span>
          </a>{" "}
          e confirma que leu a{" "}
          <a href="/privacidade" target="_blank" rel="noopener">
            Política de Privacidade
            <span className="sr-only"> (abre em nova aba)</span>
          </a>
          .
        </p>
        <Button variant="brand" size="brand"
          type="submit"
          aria-disabled={submitting || googleSubmitting}
          aria-busy={submitting}
          className="button button-dark"
        >
          <SubmitLabel submitting={submitting} idle="Criar minha conta" busy="Criando sua conta…" />
        </Button>
      </form>
    </section>
  );
}
