using Microsoft.AspNetCore.Http;

namespace SampleMiddleware;

public sealed class RequestMiddleware(RequestDelegate next)
{
    public Task InvokeAsync(HttpContext context)
    {
        context.Items[typeof(RequestMiddleware)] = true;
        return next(context);
    }
}
