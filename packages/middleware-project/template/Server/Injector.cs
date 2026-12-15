using GrapeCity.Forguncy.ServerApi;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.DependencyInjection;

namespace SampleMiddleware;

public sealed class Injector : MiddlewareInjector
{
    public override List<ServiceItem> ConfigureServices(List<ServiceItem> items, IServiceCollection services)
        => base.ConfigureServices(items, services);

    public override List<MiddlewareItem> Configure(List<MiddlewareItem> items, IApplicationBuilder app)
    {
        items.Insert(0, new MiddlewareItem
        {
            Id = "__ID__",
            Description = "__ASSEMBLY__",
            ConfigureMiddleWareAction = () => app.UseMiddleware<RequestMiddleware>()
        });
        return base.Configure(items, app);
    }
}
