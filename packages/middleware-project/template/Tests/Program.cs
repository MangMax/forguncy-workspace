using Microsoft.AspNetCore.Http;
using SampleMiddleware;

var context = new DefaultHttpContext();
var calls = 0;
var middleware = new RequestMiddleware(request =>
{
    if (request != context || request.Items[typeof(RequestMiddleware)] is not true)
        throw new InvalidOperationException("Missing request marker");
    calls++;
    return Task.CompletedTask;
});
await middleware.InvokeAsync(context);
if (calls != 1) throw new InvalidOperationException("Expected one downstream call");
Console.WriteLine("Middleware smoke test passed");
