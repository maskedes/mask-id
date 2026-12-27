'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, liveApi } from '@/lib/api';
import { birthDateProblem, latestBirthDate } from '@/lib/birth-date';
import ManagementNav from '../ManagementNav';
import DatePicker from '@/components/DatePicker';

interface Identity {
  type: string;
  value: string;
  verified_at: string | null;
}

interface ProfileResponse {
  user: {
    display_name: string | null;
    first_name: string | null;
    second_name: string | null;
    birth_name: string | null;
    birth_date: string | null;
    picture_url: string | null;
  };
  identities: Identity[];
}

/** Resize the chosen image in the browser so only a small photo is stored. */
function resizeProfileImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read that image.'));
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(new Error('Could not open that image.'));
      image.onload = () => {
        const size = 256;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const context = canvas.getContext('2d');
        if (!context) {
          reject(new Error('Image editing is not available in this browser.'));
          return;
        }
        const side = Math.min(image.width, image.height);
        context.drawImage(
          image,
          (image.width - side) / 2,
          (image.height - side) / 2,
          side,
          side,
          0,
          0,
          size,
          size,
        );
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      };
      image.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export default function ProfilePage() {
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [firstName, setFirstName] = useState('');
  const [secondName, setSecondName] = useState('');
  const [useBirthName, setUseBirthName] = useState(false);
  const [birthName, setBirthName] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [pictureUrl, setPictureUrl] = useState('');
  const [photoError, setPhotoError] = useState('');
  const [identities, setIdentities] = useState<Identity[]>([]);

  useEffect(() => {
    liveApi<ProfileResponse>('/api/account')
      .then((profile) => {
        const user = profile.user;
        setDisplayName(user.display_name ?? '');
        setFirstName(user.first_name ?? '');
        setSecondName(user.second_name ?? '');
        setBirthName(user.birth_name ?? '');
        setUseBirthName(Boolean(user.birth_name));
        setBirthDate(user.birth_date ?? '');
        setPictureUrl(user.picture_url ?? '');
        setIdentities(profile.identities ?? []);
        setLoading(false);
      })
      .catch((err) => {
        setError(err instanceof ApiError ? err.message : 'Could not load your profile');
        setLoading(false);
      });
  }, []);

  async function onPhotoChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setPhotoError('');
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setPhotoError('Choose a PNG, JPEG, or WebP image.');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setPhotoError('Choose an image smaller than 8 MB.');
      return;
    }
    try {
      setPictureUrl(await resizeProfileImage(file));
      setMessage('Photo ready. Save your profile to apply it.');
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : 'Could not prepare that image.');
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setError('');
    setMessage('');
    if (useBirthName && !birthName.trim()) {
      setError('Enter your real birth name exactly as it appears on your identity document.');
      return;
    }
    if (birthDate) {
      const problem = birthDateProblem(birthDate);
      if (problem) {
        setError(problem);
        return;
      }
    }
    setBusy(true);
    try {
      await liveApi('/api/account', {
        method: 'PATCH',
        body: JSON.stringify({
          displayName: displayName.trim() || undefined,
          firstName: firstName.trim() || null,
          secondName: secondName.trim() || null,
          birthName: useBirthName ? birthName.trim() : null,
          birthDate: birthDate || null,
          pictureUrl: pictureUrl || null,
        }),
      });
      window.dispatchEvent(new CustomEvent('m-id:account-updated'));
      setMessage('Your profile has been saved.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save your profile');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <ManagementNav current="profile" />
      <h1>Profile</h1>
      <p>
        These are the details M-ID keeps for your account. Apps only receive the
        profile fields included in a permission you approve.
      </p>

      {loading ? (
        <p className="muted">Loading your profile…</p>
      ) : (
        <form onSubmit={save} noValidate>
          <label htmlFor="profilePhoto">Profile photo</label>
          <div className="profile-photo-row">
            <div className="profile-photo-preview" aria-hidden="true">
              {pictureUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={pictureUrl} alt="" />
              ) : (
                <span>{displayName.trim().charAt(0).toUpperCase() || 'M'}</span>
              )}
            </div>
            <div className="profile-photo-copy">
              <input
                id="profilePhoto"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(event) => void onPhotoChange(event)}
              />
              <p className="field-note">
                Choose an image. It is resized in your browser before saving; the
                original file is never uploaded.
              </p>
              {pictureUrl && (
                <button type="button" className="link-button" onClick={() => setPictureUrl('')}>
                  Remove photo
                </button>
              )}
              {photoError && <p className="error">{photoError}</p>}
            </div>
          </div>

          <label htmlFor="profileDisplayName">Display name</label>
          <input
            id="profileDisplayName"
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            maxLength={100}
          />

          <label htmlFor="profileFirstName">First name</label>
          <input
            id="profileFirstName"
            value={firstName}
            onChange={(event) => setFirstName(event.target.value)}
            autoComplete="given-name"
            maxLength={100}
          />

          <label htmlFor="profileSecondName">Second name</label>
          <input
            id="profileSecondName"
            value={secondName}
            onChange={(event) => setSecondName(event.target.value)}
            autoComplete="family-name"
            maxLength={100}
          />
          <p className="field-note">
            Use the exact spelling from your ID document, passport, or other
            government-issued document.
          </p>

          <label className="check-row" htmlFor="profileUseBirthName">
            <input
              id="profileUseBirthName"
              type="checkbox"
              checked={useBirthName}
              onChange={(event) => setUseBirthName(event.target.checked)}
            />
            <span>Use my real birth name</span>
          </label>
          {useBirthName && (
            <>
              <label htmlFor="profileBirthName">Real birth name</label>
              <input
                id="profileBirthName"
                value={birthName}
                onChange={(event) => setBirthName(event.target.value)}
                maxLength={100}
                required
              />
            </>
          )}

          <label htmlFor="profileBirthDate">Date of birth</label>
          <DatePicker
            id="profileBirthDate"
            value={birthDate}
            min="0001-01-01"
            max={latestBirthDate()}
            onChange={(value) => {
              setBirthDate(value);
              setError('');
            }}
          />
          <p className="field-note">
            Leave this empty if you did not add a birth date. Any real date from one
            day ago back to year 0001 is accepted.
          </p>

          <button type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Save profile'}
          </button>
          {message && <p className="hash-status safe">{message}</p>}
          {error && <p className="error">{error}</p>}
        </form>
      )}

      <h2>Verified identities</h2>
      {identities.length === 0 ? (
        <p className="empty">No M-ID or phone identity has been added yet.</p>
      ) : (
        identities.map((identity) => (
          <div className="row" key={`${identity.type}:${identity.value}`}>
            <span>
              <strong>{identity.type === 'email' ? 'M-ID' : 'Phone'}</strong>
              <span className="muted" style={{ display: 'block' }}>{identity.value}</span>
            </span>
            <span className={identity.verified_at ? 'badge' : 'badge draft'}>
              {identity.verified_at ? 'verified' : 'unverified'}
            </span>
          </div>
        ))
      )}
    </div>
  );
}
