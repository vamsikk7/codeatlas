/**
 * F34 (2026-12-29): JAX-RS resource methods without a block body.
 *
 * The annotation window ended at the first `{` after the annotation. A method
 * with no body of its own (a Java interface declaration ending in `;`, a Kotlin
 * expression body `= …`) has no such brace, so the window ran on into the NEXT
 * member and found its `@Path("/{name}")`. The bare `@GET` then deferred to a
 * `@Path` that belonged to another method, and the endpoint vanished:
 * `GET properties` in Jersey's system-properties example and `GET /pets`
 * (`fun all() = …`) in the Micronaut JAX-RS guide.
 *
 * Routes include the resource class's `@Path` (F39).
 */
import { describe, it, expect } from 'vitest';
import { detectFrameworkApis } from '../frameworkDetector';

const rows = (src: string, file: string, lang: 'java' | 'kotlin') =>
    detectFrameworkApis(src, file, lang)
        .map((a) => `${a.method} ${a.route} ${a.handlerName}`)
        .sort();

describe('JAX-RS methods with no block body (F34)', () => {
    it('detects a @GET declared on a Java interface', () => {
        const src = `
package org.example;
import jakarta.ws.rs.*;

@Path("properties")
@Produces(MediaType.TEXT_PLAIN)
public interface PropertyNamesResource {
    @GET
    Set<String> getPropertyNames();

    @Path("{name}")
    public PropertyResource getProperty(@PathParam("name") String name);
}
`;
        expect(rows(src, 'src/main/java/org/example/PropertyNamesResource.java', 'java')).toEqual([
            'GET /properties getPropertyNames',
            'PATH /properties/{name} getProperty',
        ]);
    });

    it('detects Kotlin expression-bodied resource methods', () => {
        const src = `
package example.micronaut

import jakarta.ws.rs.*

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
        expect(rows(src, 'src/main/kotlin/example/micronaut/PetResource.kt', 'kotlin')).toEqual([
            'GET /pets all',
            'GET /pets/{name} byName',
            'POST /pets save',
        ]);
    });

    it('still merges @GET + @Path on a method with a block body into one record', () => {
        const src = `
@Path("/users")
public class UserResource {
    @GET
    @Path("/{id}")
    public User get(@PathParam("id") Long id) { return null; }

    @POST
    public User create(User u) { return u; }
}
`;
        expect(rows(src, 'src/main/java/UserResource.java', 'java')).toEqual([
            'GET /users/{id} get',
            'POST /users create',
        ]);
    });
});
