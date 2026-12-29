/**
 * F39 (2026-12-29): a JAX-RS route is the URL the server serves (D-8), so the
 * resource class's `@Path` prefixes every method route in that class.
 *
 * Before, `@Path("/pets") class PetResource { @GET @Path("/{name}") … }` gave
 * `GET /{name}` where the server answers `/pets/{name}`, so API Testing and
 * MCP lookups by URL missed it. Spring (`@RequestMapping`) and NestJS
 * (`@Controller`) already compose their class prefixes.
 */
import { describe, it, expect } from 'vitest';
import { detectFrameworkApis } from '../frameworkDetector';

const rows = (src: string, file: string, lang: 'java' | 'kotlin') =>
    detectFrameworkApis(src, file, lang)
        .filter((a) => a.method !== 'MIDDLEWARE')
        .map((a) => `${a.method} ${a.route} ${a.handlerName}`)
        .sort();

describe('JAX-RS class @Path prefixes method routes (F39)', () => {
    it('composes the class prefix in Kotlin, including expression bodies', () => {
        const src = `
@Path("/pets")
class PetResource(private val petRepository: PetRepository) {
    @GET
    fun all() = petRepository.findAll()

    @GET
    @Path("/{name}")
    fun byName(@PathParam("name") petsName: String) = petRepository.findByName(petsName)

    @POST
    fun save(@Body petSave: PetSave) {
        petRepository.save(petSave)
    }
}
`;
        expect(rows(src, 'src/main/kotlin/PetResource.kt', 'kotlin')).toEqual([
            'GET /pets all',
            'GET /pets/{name} byName',
            'POST /pets save',
        ]);
    });

    it('composes prefixes written without a leading slash, and sub-resource locators', () => {
        const src = `
@Path("properties")
public interface PropertyNamesResource {
    @GET
    Set<String> getPropertyNames();

    @Path("{name}")
    public PropertyResource getProperty(@PathParam("name") String name);
}
`;
        expect(rows(src, 'src/main/java/PropertyNamesResource.java', 'java')).toEqual([
            'GET /properties getPropertyNames',
            'PATH /properties/{name} getProperty',
        ]);
    });

    it('scopes each prefix to its own class body', () => {
        const src = `
@Path("/a")
public class AResource {
    public static class Helper {
        public String help() { return "{"; }
    }

    @GET
    public String getA() { return "a"; }
}

public class BResource {
    @GET
    public String getB() { return "b"; }
}
`;
        expect(rows(src, 'src/main/java/Resources.java', 'java')).toEqual([
            'GET / getB',
            'GET /a getA',
        ]);
    });

    it('leaves Spring class prefixes as they were', () => {
        const src = `
@RestController
@RequestMapping("/owners")
public class OwnerController {
    @GetMapping("/new")
    public String initCreationForm() { return "x"; }
}
`;
        expect(rows(src, 'src/main/java/OwnerController.java', 'java')).toEqual(['GET /owners/new initCreationForm']);
    });
});
