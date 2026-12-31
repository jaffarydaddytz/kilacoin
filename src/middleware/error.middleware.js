// Handle unknown endpoints
export const notFound = (req, res) => {

    return res.status(404).json({
        status: 'error',
        message: 'Endpoint not found',
        request_id: req.requestId
    });
};

// Centralized Express error handling
export const globalErrorHandler = (error, req, res, next) => {

    if (res.headersSent) {
        return next(error);
    }

    let statusCode = 500;
    let message = 'Internal server error';

    if (error.type === 'entity.parse.failed') {

        statusCode = 400;
        message = 'Invalid JSON request body';

    } else if (error.type === 'entity.too.large') {

        statusCode = 413;
        message = 'Request body exceeds the allowed size';

    } else if (
        error.type === 'encoding.unsupported' ||
        error.type === 'charset.unsupported'
    ) {

        statusCode = 415;
        message = 'Unsupported request encoding';

    } else if (error instanceof URIError) {

        statusCode = 400;
        message = 'Invalid request URL';

    } else if (
        Number.isInteger(error.statusCode) &&
        error.statusCode >= 400 &&
        error.statusCode < 500
    ) {

        statusCode = error.statusCode;
        message = 'Invalid request';
    }

    if (statusCode >= 500) {

        console.error({
            request_id: req.requestId,
            method: req.method,
            error_type: error.name,
            error_code: error.code,
            status: statusCode
        });
    }

    return res.status(statusCode).json({
        status: 'error',
        message,
        request_id: req.requestId
    });
};
