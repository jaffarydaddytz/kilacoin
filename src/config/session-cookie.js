const production = process.env.NODE_ENV === 'production';

export const SESSION_COOKIE = production
    ? '__Host-kilacoin_session'
    : 'kilacoin_session';

const cookieOptions = {
    httpOnly: true,
    secure: production,
    sameSite: 'lax',
    path: '/'
};

// Only accept browser sessions from our configured frontend
export function trustedBrowser(req) {
    const origin = req.get('Origin');
    const frontend = process.env.FRONTEND_URL;

    return Boolean(
        frontend &&
        origin &&
        origin === frontend &&
        req.get('X-KilaCoin-Client') === 'web'
    );
}

// Store the existing JWT until its original expiration
export function setSessionCookie(res, token, expiresAt) {
    const expires = new Date(expiresAt);

    if (
        !Number.isFinite(expires.getTime()) ||
        expires.getTime() <= Date.now()
    ) {
        throw new Error('Invalid session expiration');
    }

    res.cookie(SESSION_COOKIE, token, {
        ...cookieOptions,
        expires
    });
}

// Remove browser session
export function clearSessionCookie(res) {
    res.clearCookie(SESSION_COOKIE, cookieOptions);
}
