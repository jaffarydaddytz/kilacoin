export function emailConfigured() {
    return Boolean(
        process.env.RESEND_API_KEY?.trim() &&
        process.env.EMAIL_FROM?.trim()
    );
}

export async function sendSecurityEmail(email, type, token) {

    const reset = type === 'reset';

    const subject = reset
        ? 'Reset your KilaCoin password'
        : 'Verify your KilaCoin email';

    const text = [
        'Hello,',
        '',
        reset
            ? 'Use this code to reset your KilaCoin password.'
            : 'Use this code to verify your KilaCoin email.',
        '',
        token,
        '',
        reset
            ? 'This code expires in 15 minutes.'
            : 'This code expires in 24 hours.',
        '',
        'If you did not request this, ignore this email.',
        '',
        'KilaCoin'
    ].join('\n');

    const response = await fetch(
        'https://api.resend.com/emails',
        {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                from: process.env.EMAIL_FROM,
                to: [email],
                subject,
                text
            }),
            signal: AbortSignal.timeout(10000)
        }
    );

    if (!response.ok) {
        throw new Error('Email delivery failed');
    }
}
