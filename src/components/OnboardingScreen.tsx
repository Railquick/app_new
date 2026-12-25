import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ArrowLeft, Loader2, ShieldCheck, User as UserIcon, X } from 'lucide-react';
import type { AppTheme, UserProfile } from '../types';
import { extractIndianMobileDigits, validateIndianMobile } from '../lib/validation';

interface OnboardingScreenProps {
  user: UserProfile;
  theme?: AppTheme;
  onComplete: (chosenName: string, phoneTenDigits: string) => Promise<{ ok: boolean; error?: string }>;
}

const STEP_HERO_MEDIA = {
  name: {
    src: '/assets/coming-soon-bg.jpg',
    alt: 'RailQuick express train delivery at station platform',
    objectPosition: 'object-[50%_26%]',
  },
  phone: {
    src: '/assets/tracking-dispatched.jpg',
    alt: 'RailQuick runner bringing your parcel to the coach',
    objectPosition: 'object-[50%_18%]',
  },
} as const;

export const OnboardingScreen: React.FC<OnboardingScreenProps> = ({
  user,
  theme = 'light',
  onComplete,
}) => {
  const isDark = theme === 'dark';
  const initialCleanName =
    user.preferredName ||
    (user.fullName && user.fullName !== 'RailQuick Passenger' ? user.fullName : '');
  const existingDigits = extractIndianMobileDigits(user.phone || '');

  const [step, setStep] = useState<'name' | 'phone'>('name');
  const [nameInput, setNameInput] = useState(initialCleanName);
  const [phoneInput, setPhoneInput] = useState(
    validateIndianMobile(existingDigits).ok ? existingDigits : ''
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const nameRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (step === 'name') {
        nameRef.current?.focus();
      } else {
        phoneRef.current?.focus();
      }
    }, 100);
    return () => window.clearTimeout(timer);
  }, [step]);

  const trimmedName = nameInput.trim().replace(/\s+/g, ' ');
  const isNameValid = trimmedName.length >= 2;
  const phoneCheck = validateIndianMobile(phoneInput);
  const cleanDigits = phoneCheck.digits;
  const isPhoneValid = phoneCheck.ok;
  const livePhoneHint =
    phoneInput.length > 0 && !/^[6-9]/.test(phoneInput)
      ? 'Indian mobile numbers must start with 6, 7, 8, or 9.'
      : null;

  const handleNextStep = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isNameValid) {
      setErrorMsg('Please enter your name');
      return;
    }
    setErrorMsg(null);
    setStep('phone');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isNameValid) {
      setStep('name');
      setErrorMsg('Please enter your name');
      return;
    }
    if (!phoneCheck.ok) {
      setErrorMsg(phoneCheck.error || 'Please enter a valid 10-digit Indian mobile number.');
      return;
    }

    setErrorMsg(null);
    setSaving(true);
    try {
      const result = await onComplete(trimmedName, cleanDigits);
      if (!result.ok) {
        setErrorMsg(result.error || 'Could not save details. Please try again.');
        setSaving(false);
      }
    } catch {
      setErrorMsg('Something went wrong. Please try again.');
      setSaving(false);
    }
  };

  const heroMedia = STEP_HERO_MEDIA[step];

  return (
    <div
      className={`h-dvh max-h-dvh w-full flex flex-col justify-between overflow-hidden relative transition-colors ${
        isDark ? 'bg-[#0C0F14] text-white' : 'bg-white text-[#0F172A]'
      }`}
    >
      {/* Top Full-Bleed Real Photographic Header (Distinct for Step 1 & Step 2) */}
      <div className="relative flex-1 min-h-0 w-full overflow-hidden bg-slate-900">
        <AnimatePresence mode="wait">
          <motion.img
            key={heroMedia.src}
            src={heroMedia.src}
            alt={heroMedia.alt}
            initial={{ opacity: 0.4, scale: 1.04 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0.4 }}
            transition={{ duration: 0.32, ease: 'easeOut' }}
            className={`absolute inset-0 w-full h-full object-cover ${heroMedia.objectPosition}`}
          />
        </AnimatePresence>

        {/* Top scrim for clean controls legibility + bottom seam blend into white sheet */}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-black/45 via-black/15 to-transparent z-10" />
        <div
          className={`pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t ${
            isDark ? 'from-[#12161E] via-[#12161E]/45' : 'from-white via-white/35'
          } to-transparent z-10`}
        />

        {/* Top Overlay Bar: Back Button on Mobile Step + 1,30,000+ Badge */}
        <div className="relative z-20 pt-[max(1rem,env(safe-area-inset-top))] px-5 flex items-center justify-between min-h-[42px]">
          {step === 'phone' ? (
            <button
              type="button"
              onClick={() => {
                setErrorMsg(null);
                setStep('name');
              }}
              aria-label="Go back"
              className="w-9 h-9 rounded-full bg-white/95 hover:bg-white text-[#0F172A] flex items-center justify-center shadow-md cursor-pointer transition-transform active:scale-95"
            >
              <ArrowLeft className="w-4 h-4 stroke-[2.4]" />
            </button>
          ) : (
            <span className="px-3 py-1 rounded-full bg-white/92 backdrop-blur text-[12.5px] font-black tracking-tight text-[#0C831F] shadow-sm">
              RailQuick
            </span>
          )}

          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/95 backdrop-blur text-[11px] font-extrabold text-[#0C831F] shadow-sm border border-emerald-950/5">
            <span className="w-1.5 h-1.5 rounded-full bg-[#22C55E]" />
            <span>1,30,000+ Waitlisted</span>
          </div>
        </div>
      </div>

      {/* Snug Rounded Bottom Sheet */}
      <motion.div
        initial={{ y: 16, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.24 }}
        className={`relative z-20 shrink-0 -mt-6 rounded-t-[28px] px-5 pt-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-[0_-16px_42px_rgba(15,23,42,0.14)] border-t ${
          isDark ? 'bg-[#12161E] border-white/10' : 'bg-white border-slate-100'
        }`}
      >
        {step === 'name' ? (
          <form onSubmit={handleNextStep}>
            <div className="flex items-center gap-1.5 mb-2.5">
              <span className="h-1.5 w-6 rounded-full bg-[#0C831F]" />
              <span className={`h-1.5 w-2 rounded-full ${isDark ? 'bg-white/15' : 'bg-slate-200'}`} />
            </div>

            <h1 className="text-[22px] font-black tracking-[-0.025em] leading-[1.2]">
              What do we call you?
            </h1>
            <p className={`mt-1 text-[13px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
              Used to hand over orders at your coach &amp; berth
            </p>

            <div
              className={`mt-4 h-[54px] w-full rounded-2xl border px-3.5 flex items-center gap-2.5 transition-all ${
                isDark
                  ? 'bg-[#1A1F29] border-white/12 focus-within:border-[#22C55E]'
                  : 'bg-[#F8FAFC] border-slate-200 focus-within:bg-white focus-within:border-[#0C831F]'
              }`}
            >
              <UserIcon className="w-[18px] h-[18px] text-slate-400 shrink-0" />
              <input
                ref={nameRef}
                type="text"
                value={nameInput}
                onChange={(e) => {
                  setNameInput(e.target.value);
                  if (errorMsg) setErrorMsg(null);
                }}
                placeholder="Enter your name"
                autoComplete="name"
                maxLength={40}
                className={`flex-1 min-w-0 bg-transparent text-[15.5px] font-bold outline-none ${
                  isDark
                    ? 'text-white placeholder:text-slate-500 placeholder:font-medium'
                    : 'text-[#0F172A] placeholder:text-slate-400 placeholder:font-medium'
                }`}
              />
              {nameInput.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setNameInput('');
                    setErrorMsg(null);
                    nameRef.current?.focus();
                  }}
                  aria-label="Clear name"
                  className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 cursor-pointer ${
                    isDark ? 'text-slate-400 hover:bg-white/10' : 'text-slate-400 hover:bg-slate-200/70'
                  }`}
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {(errorMsg || livePhoneHint) && (
              <p className="mt-2 text-[12.5px] font-semibold text-red-500">
                {errorMsg || livePhoneHint}
              </p>
            )}

            <motion.button
              whileTap={isNameValid ? { scale: 0.985, y: 1 } : undefined}
              type="submit"
              disabled={!isNameValid}
              className={`mt-4 w-full h-[52px] rounded-2xl text-[15.5px] font-black transition-all flex items-center justify-center cursor-pointer ${
                isNameValid
                  ? 'bg-[#0C831F] hover:bg-[#0A6E1A] text-white border border-[#075813] border-b-[4px] border-b-[#05450E] shadow-[0_8px_20px_rgba(12,131,31,0.22)]'
                  : isDark
                  ? 'bg-white/10 text-slate-500 border border-white/5 cursor-not-allowed'
                  : 'bg-[#E5E7EB] text-[#9CA3AF] border border-slate-200 cursor-not-allowed'
              }`}
            >
              Continue
            </motion.button>

            <p className="mt-3 text-center text-[11.5px] font-semibold text-slate-400 inline-flex w-full items-center justify-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#0C831F] shrink-0" />
              <span>1,30,000+ customers waitlisted across India</span>
            </p>
          </form>
        ) : (
          <form onSubmit={handleSubmit}>
            <div className="flex items-center gap-1.5 mb-2.5">
              <span className="h-1.5 w-2 rounded-full bg-[#0C831F]/35" />
              <span className="h-1.5 w-6 rounded-full bg-[#0C831F]" />
            </div>

            <h1 className="text-[22px] font-black tracking-[-0.025em] leading-[1.2]">
              Add your mobile number
            </h1>
            <p className={`mt-1 text-[13px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
              Runner coordinates your seat delivery on this number
            </p>

            <div
              className={`mt-4 h-[54px] w-full rounded-2xl border px-4 flex items-center transition-all ${
                isDark
                  ? 'bg-[#1A1F29] border-white/12 focus-within:border-[#22C55E]'
                  : 'bg-[#F8FAFC] border-slate-200 focus-within:bg-white focus-within:border-[#0C831F]'
              }`}
            >
              <span
                className={`text-[15.5px] font-extrabold pr-3 mr-3 border-r select-none shrink-0 ${
                  isDark ? 'text-slate-200 border-white/15' : 'text-[#0F172A] border-slate-200'
                }`}
              >
                +91
              </span>
              <input
                ref={phoneRef}
                type="tel"
                inputMode="numeric"
                autoComplete="tel-national"
                maxLength={10}
                value={phoneInput}
                onChange={(e) => {
                  const digits = extractIndianMobileDigits(e.target.value);
                  setPhoneInput(digits);
                  if (errorMsg) setErrorMsg(null);
                }}
                placeholder="10-digit mobile number"
                className={`flex-1 min-w-0 bg-transparent text-[15.5px] font-bold tracking-[0.02em] outline-none ${
                  isDark
                    ? 'text-white placeholder:text-slate-500 placeholder:font-medium placeholder:tracking-normal'
                    : 'text-[#0F172A] placeholder:text-slate-400 placeholder:font-medium placeholder:tracking-normal'
                }`}
              />
              {phoneInput.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setPhoneInput('');
                    setErrorMsg(null);
                    phoneRef.current?.focus();
                  }}
                  aria-label="Clear mobile number"
                  className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 cursor-pointer ${
                    isDark ? 'text-slate-400 hover:bg-white/10' : 'text-slate-400 hover:bg-slate-200/70'
                  }`}
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {(errorMsg || livePhoneHint) && (
              <p className="mt-2 text-[12.5px] font-semibold text-red-500">
                {errorMsg || livePhoneHint}
              </p>
            )}

            <motion.button
              whileTap={isPhoneValid && !saving ? { scale: 0.985, y: 1 } : undefined}
              type="submit"
              disabled={!isPhoneValid || saving}
              className={`mt-4 w-full h-[52px] rounded-2xl text-[15.5px] font-black transition-all flex items-center justify-center gap-2 cursor-pointer ${
                isPhoneValid && !saving
                  ? 'bg-[#0C831F] hover:bg-[#0A6E1A] text-white border border-[#075813] border-b-[4px] border-b-[#05450E] shadow-[0_8px_20px_rgba(12,131,31,0.22)]'
                  : isDark
                  ? 'bg-white/10 text-slate-500 border border-white/5 cursor-not-allowed'
                  : 'bg-[#E5E7EB] text-[#9CA3AF] border border-slate-200 cursor-not-allowed'
              }`}
            >
              {saving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Continue</span>
                </>
              ) : (
                'Continue'
              )}
            </motion.button>

            <p className="mt-3 text-center text-[11.5px] font-semibold text-slate-400 inline-flex w-full items-center justify-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#0C831F] shrink-0" />
              <span>1,30,000+ customers waitlisted across India</span>
            </p>
          </form>
        )}
      </motion.div>
    </div>
  );
};
