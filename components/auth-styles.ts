// Shared look for the signed-out pages (signup, forgot/reset password):
// a white card on the same navy-to-blue gradient as the login page.
export const AUTH_BACKGROUND =
  "linear-gradient(160deg, var(--navy) 0%, #2f5d8c 45%, var(--blue) 100%)";

export const AUTH_CSS = `
  .login-root, .signup-root {
    min-height: 100vh; display: flex; align-items: center; justify-content: center;
    padding: 40px 16px; background: ${AUTH_BACKGROUND};
    font-family: var(--font-manrope), system-ui, sans-serif;
  }
  .login-bg { display: none; }
  .login-card {
    width: 100%; max-width: 420px; background: #fff; color: var(--navy);
    border-radius: 16px; padding: 36px 32px 32px;
    box-shadow: 0 24px 60px rgba(10, 20, 40, 0.35);
    animation: cardIn 0.45s cubic-bezier(0.16, 1, 0.3, 1) both;
  }
  @keyframes cardIn {
    from { opacity: 0; transform: translateY(16px); }
    to { opacity: 1; transform: none; }
  }
  .login-brand { display: flex; justify-content: center; margin-bottom: 24px; }
  .login-header { margin-bottom: 24px; text-align: center; }
  .login-header h1 { font-size: 26px; font-weight: 700; color: var(--navy); letter-spacing: -0.02em; margin-bottom: 6px; }
  .login-header p { font-size: 14px; color: var(--gray); }
  .login-form { display: flex; flex-direction: column; gap: 18px; }
  .field { display: flex; flex-direction: column; gap: 6px; }
  .field label { font-size: 14px; color: #374151; font-weight: 500; }
  .field input {
    background: #fff; border: 1px solid #d1d5db; border-radius: 8px;
    padding: 12px 16px; color: #1f2937; font-size: 15px; outline: none; width: 100%;
    transition: border-color 0.2s, box-shadow 0.2s;
  }
  .field input::placeholder { color: #9ca3af; }
  .field input:focus { border-color: var(--teal); box-shadow: 0 0 0 3px color-mix(in srgb, var(--teal) 20%, transparent); }
  .error-msg {
    display: flex; align-items: center; gap: 8px; font-size: 13px; color: #dc2626;
    background: #fef2f2; border: 1px solid #fecaca; border-radius: 8px; padding: 10px 14px;
  }
  .login-btn {
    background: var(--navy); border: none; border-radius: 8px; color: #fff;
    font-size: 15px; font-weight: 600; cursor: pointer; height: 48px; width: 100%;
    display: flex; align-items: center; justify-content: center; margin-top: 4px;
    transition: background 0.2s;
  }
  .login-btn:hover:not(:disabled) { background: var(--navy-hover); }
  .login-btn:disabled { opacity: 0.6; cursor: not-allowed; }
  .login-card a { color: var(--teal); font-weight: 600; }
  .spinner {
    width: 18px; height: 18px; border: 2px solid rgba(255,255,255,0.3);
    border-top-color: #fff; border-radius: 50%; animation: spin 0.7s linear infinite;
  }
  @keyframes spin { to { transform: rotate(360deg); } }
  .success-state { text-align: center; padding: 12px 0; }
  .success-icon { font-size: 44px; margin-bottom: 12px; }
  .success-state h2 { font-size: 22px; color: var(--navy); margin-bottom: 8px; font-weight: 700; }
  .success-state p { font-size: 14px; color: var(--gray); line-height: 1.6; }
`;
