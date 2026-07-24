import express, {Express, Request, Response} from 'express';
import pinoHttp from 'pino-http'
import { logger } from './shared/logging/logger'
import { requestContext } from './shared/http/context.middleware'
import { errorHandler } from './shared/http/error.middleware';
import { ok } from './shared/http/response';

export function createApp(): Express {
    const app = express();
    app.use(requestContext);
    app.use(pinoHttp({ logger }))
    app.use(express.json());
    
    app.get('/health',(_req:Request, res:Response)=>{
        ok( res, {status:'ok'})
    })
    
    app.use(errorHandler)
    return app
}